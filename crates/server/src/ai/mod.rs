//! AI organizing: jobs turned into tasks in the background, or into suggestions for a folder's
//! tasks, or into a report on some days of the recap, with each user's own model. See `docs/ai.md`.

pub mod actions;
pub mod llm;
pub mod notes;
pub mod organize;
pub mod plugin;
pub mod recap;
pub mod says;
pub mod secret;
pub mod settings;
pub mod tidy;
pub mod usage;

use std::collections::{BTreeSet, HashSet};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use nexttodo_core::board::{Board, Now};
use nexttodo_core::filter;
use nexttodo_core::i18n;
use nexttodo_core::model::{
    AiJob, AiJobId, Attachment, CallState, CompletionMark, ForPlugins, Holder, JobKind, JobState, MutationId, PluginId, RunId, Suggestion,
    Tag, TaskId,
};
use nexttodo_core::ops::Op;
use nexttodo_core::tags;
use nexttodo_core::tr;
use rusqlite::{Connection, params};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::{Notify, Semaphore, SemaphorePermit, oneshot};
use uuid::Uuid;

use crate::auth::Auth;
use crate::drive::{self, Drive, Maker, Route, StepFn};
use crate::error::{ApiError, Json};
use crate::mutate::{self, Actor, Done, JobStep, asked};
use crate::rt::Instant;
use crate::store;
use crate::{AppState, Hub};
use actions::{First, Handed, Mentioned};
use llm::{Api, Config};
use notes::notes_along;
use organize::OrganizedTask;
use secret::SecretKey;
use settings::{checked, kept, unopened};

/// Who the changes made for jobs are by.
pub const ACTOR: &str = "AI 整理";

/// How long a job's model may take to answer.
const TIMEOUT: Duration = Duration::from_secs(300);
/// How many jobs are organized and plugins' calls made at once, of all users together.
const SLOTS: usize = 4;

fn check_completion_mark(done: &Option<CompletionMark>) -> Result<(), ApiError> {
    if let Some(CompletionMark::Date(date)) = done {
        mutate::check_completion_date(date).map_err(|e| ApiError::invalid(e, Some("done".into())))?;
    }
    Ok(())
}

/// Who the changes made for jobs are by.
fn actor(owner: &str) -> Actor<'_> {
    Actor { user: owner, token_id: "", via: Some(ACTOR), plugin: None }
}

fn maker(owner: &str) -> Maker {
    Maker { user: owner.to_owned(), token_id: String::new(), via: Some(ACTOR.to_owned()) }
}

pub struct Ai {
    /// Opens the API keys kept on the server; without it they can only be kept on devices.
    secret: Option<SecretKey>,
    api: Arc<dyn Api>,
    /// Users with a job being organized: one at a time each, as some providers take one request at
    /// a time.
    busy: Mutex<HashSet<String>>,
    /// The plugins of users with a call under way: one at a time each (docs/design/plugins/runtime.md#调用-ai).
    asking: Mutex<BTreeSet<(String, PluginId)>>,
    slots: Semaphore,
    /// A job has ended, and its user may have another waiting.
    freed: Notify,
}

impl Ai {
    pub fn new(secret: Option<SecretKey>, api: Arc<dyn Api>) -> Self {
        Ai { secret, api, busy: Mutex::default(), asking: Mutex::default(), slots: Semaphore::new(SLOTS), freed: Notify::new() }
    }

    /// `owner`'s turn to have a job organized; none while they have one being organized.
    fn claim(self: &Arc<Self>, owner: &str) -> Option<Turn> {
        let mut busy = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
        busy.insert(owner.to_owned()).then(|| Turn { ai: self.clone(), owner: owner.to_owned() })
    }
}

/// A user's turn to have a job organized, over when dropped.
struct Turn {
    ai: Arc<Ai>,
    owner: String,
}

impl Drop for Turn {
    fn drop(&mut self) {
        self.ai.busy.lock().unwrap_or_else(PoisonError::into_inner).remove(&self.owner);
        self.ai.freed.notify_one();
    }
}

// The queue.

/// Organizes the jobs of users whose settings are on the server, until the server stops: each change
/// to a user's data, and each job that ends, has it look for a job to start.
pub async fn run_queue(st: AppState) {
    let mut changes = st.hub.subscribe();
    let mut owner = None;
    loop {
        let _ = start_waiting(&st, owner.take()).await;
        owner = tokio::select! {
            note = changes.recv() => match note {
                Ok(o) => Some(o.to_string()),
                Err(RecvError::Lagged(_)) => None,
                Err(RecvError::Closed) => return,
            },
            () = st.ai.freed.notified() => None,
        };
    }
}

/// Fails the jobs that were being organized when the server stopped. Syncing through a drive, those of
/// the rounds this device started (docs/local/drive.md#运行): queued before any request, and not waited for,
/// as the drive may be out of reach.
pub async fn interrupted(st: &AppState) -> Result<(), ApiError> {
    let _direct = match st.drive.route().await {
        Route::Drive(drive) => {
            let rounds = own_rounds(st).await?;
            // No request to answer: in the language of the one they are of, as without a drive.
            if let Some((_, _, owner)) = rounds.first() {
                let owner = owner.clone();
                let language = st.db.call(move |c| Ok(store::language(c, &owner)?)).await?;
                i18n::answering(language, async { cut_rounds(st, &drive, rounds, cut()) }).await;
            }
            return Ok(());
        }
        Route::Direct(held) => held,
    };
    let (now, hub) = (st.clock.now(), st.hub.clone());
    st.db.call(move |c| fail_running(c, &hub, cut, now)).await
}

/// Fails the jobs being organized, with `error` in their owners' languages, directly: as the server
/// starts without a drive, and as syncing through one is turned on, before its first snapshot
/// (docs/local/drive.md#运行).
pub(crate) fn fail_running(c: &mut Connection, hub: &Hub, error: fn() -> String, now: i64) -> Result<(), ApiError> {
    let running: Vec<(String, AiJobId, Option<MutationId>)> = c
        .prepare("SELECT owner_id, id, run FROM ai_jobs WHERE state = 'running'")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    for (owner, id, run) in running {
        let why = i18n::answering_blocking(store::language(c, &owner)?, error);
        let failed = |c: &Connection, a: &Actor, now| mutate::failed(c, a, id, JobState::Running, &why, now);
        mutate::step(c, &actor(&owner), MutationId(Uuid::now_v7()), now, failed)?;
        // None begun by an earlier version.
        if let Some(run) = run {
            store::forget_calls(c, run)?;
        }
        hub.changed(&owner);
    }
    Ok(())
}

/// Starts the oldest waiting job of each user with settings on the server, `owner` alone if given,
/// unless they have one being organized.
async fn start_waiting(st: &AppState, owner: Option<String>) -> Result<(), ApiError> {
    let waiting = st
        .db
        .call(move |c| {
            let rows = c
                .prepare_cached(
                    "SELECT j.owner_id, j.id FROM ai_jobs j JOIN ai_configs s ON s.user_id = j.owner_id AND s.active
                     WHERE j.state = 'waiting' AND (?1 IS NULL OR j.owner_id = ?1) ORDER BY j.id",
                )?
                .query_map([owner], |r| Ok((r.get::<_, String>(0)?, r.get::<_, AiJobId>(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })
        .await?;
    let mut seen = HashSet::new();
    for (owner, job) in waiting {
        if !seen.insert(owner.clone()) {
            continue;
        }
        let Some(turn) = st.ai.claim(&owner) else { continue };
        let ai = st.ai.clone();
        let (kept, language) = st.db.call(move |c| Ok((kept(c, &owner)?, store::language(c, &owner)?))).await?;
        // Gone meanwhile, to be kept on the user's devices: the job waits for one of them.
        let Some(kept) = kept else { continue };
        // In its owner's language: what it fails with, and the job, which goes on with no request of theirs.
        i18n::answering(language, async {
            match kept.key(ai.secret.as_ref(), &turn.owner) {
                Some(key) => {
                    start(st, turn, job, kept.config(key)).await?;
                }
                None => {
                    let (owner, now, hub) = (turn.owner.clone(), st.clock.now(), st.hub.clone());
                    st.db
                        .call(move |c| {
                            let failed = |c: &Connection, a: &Actor, now| mutate::failed(c, a, job, JobState::Waiting, &unopened(), now);
                            mutate::step(c, &actor(&owner), MutationId(Uuid::now_v7()), now, failed)?;
                            hub.changed(&owner);
                            Ok(())
                        })
                        .await?;
                }
            }
            Ok::<_, ApiError>(())
        })
        .await?;
    }
    Ok(())
}

/// A round this device started, as `sync_runs` keeps it: the change that began it, its job, and the
/// job's owner.
pub(crate) type OwnRound = (MutationId, AiJobId, String);

/// The rounds this device started that may still be on.
pub(crate) async fn own_rounds(st: &AppState) -> Result<Vec<OwnRound>, ApiError> {
    st.db
        .call(|c| {
            let mut rows = c.prepare("SELECT run, job_id, (SELECT id FROM users) FROM sync_runs")?;
            Ok(rows.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<_, _>>()?)
        })
        .await
}

/// Fails, with `error`, the jobs of `rounds` still in them, through `drive`: rounds whose organizing
/// has ended, as the server stopped, or as syncing did and resumed after stopping failed.
pub(crate) fn cut_rounds(st: &AppState, drive: &Drive, rounds: Vec<OwnRound>, error: String) {
    for (run, failed) in fail_rounds(drive, rounds, error) {
        let st = st.clone();
        crate::spawn(async move {
            if failed.await.is_ok() {
                forget(&st, run).await;
            }
        });
    }
}

/// Fails the jobs this device is organizing, as syncing through `drive` stops (docs/local/drive.md#运行),
/// waiting a while only: those whose failure isn't written by then stay as they are on the other
/// devices, to be deleted there.
pub(crate) async fn end_rounds(st: &AppState, drive: &Drive) {
    // A failure to read them is logged as it is made; syncing stops all the same.
    let Ok(rounds) = own_rounds(st).await else { return };
    let failing = fail_rounds(drive, rounds, stopped());
    let _ = crate::rt::timeout(drive::WAIT, async {
        for (_, failed) in failing {
            let _ = failed.await;
        }
    })
    .await;
}

/// Queues failing, with `error`, the jobs of `rounds` still in them: each round, and its failure's
/// answer.
fn fail_rounds(
    drive: &Drive,
    rounds: Vec<OwnRound>,
    error: String,
) -> Vec<(MutationId, impl Future<Output = Result<bool, ApiError>> + use<>)> {
    rounds
        .into_iter()
        .map(|(run, job, owner)| {
            let cut = within(job, run, failing(job, error.clone()));
            (run, drive.step(maker(&owner), MutationId(Uuid::now_v7()), cut))
        })
        .collect()
}

fn cut() -> String {
    tr!("服务器重启，整理中断")
}

pub(crate) fn stopped() -> String {
    tr!("停止同步，整理中断")
}

/// Starts organizing `job` in `turn`; whether it was still waiting to be. Syncing through a drive, it
/// starts once that is in the drive, however long it takes, and the request waits a while only.
async fn start(st: &AppState, turn: Turn, job: AiJobId, config: Config) -> Result<bool, ApiError> {
    let _direct = match st.drive.route().await {
        Route::Drive(drive) => return start_synced(st, drive, turn, job, config).await,
        Route::Direct(held) => held,
    };
    let run = MutationId(Uuid::now_v7());
    let started = make_here(st, maker(&turn.owner), run, starting(job)).await?;
    if started {
        crate::spawn(organize(st.clone(), turn, job, config, Round { run, way: Way::Here { since: st.drive.turned_on() } }));
    }
    Ok(started)
}

/// Starts organizing `job` through `drive`: once that is in the drive, however long it takes. The
/// request waits a while only.
async fn start_synced(st: &AppState, drive: Arc<Drive>, turn: Turn, job: AiJobId, config: Config) -> Result<bool, ApiError> {
    // Kept before the start is written: should the app stop before the start is in here, the next
    // start of the app knows to end the round.
    let run = MutationId(Uuid::now_v7());
    st.db.call(move |c| Ok(c.execute("INSERT INTO sync_runs (run, job_id) VALUES (?1, ?2)", params![run, job])?)).await?;
    let started = drive.step(maker(&turn.owner), run, starting(job));
    let (tell, told) = oneshot::channel();
    let st = st.clone();
    crate::spawn(async move {
        let started = started.await;
        let go = matches!(started, Ok(true));
        // The request may have stopped waiting.
        let _ = tell.send(started);
        if go {
            organize(st, turn, job, config, Round { run, way: Way::Drive(drive) }).await;
        } else {
            forget(&st, run).await;
        }
    });
    match crate::rt::timeout(drive::WAIT, told).await {
        Ok(started) => started.expect("the task tells"),
        Err(_) => Err(ApiError::unavailable(tr!("暂时无法连接网盘，连接后开始整理"))),
    }
}

/// One round of organizing a job or of having its calls done, which change `run` began: its changes count only while the job is
/// still in it, not once it was deleted and that undone, say (docs/local/drive.md#运行).
struct Round {
    run: MutationId,
    way: Way,
}

/// Where the changes of a round go.
enum Way {
    /// Made here at once, the round having begun as syncing had been turned on `since` times: over once it is again,
    /// as the job is failed then.
    Here { since: u64 },
    /// Through the drive.
    Drive(Arc<Drive>),
}

/// Makes change `id` to `owner`'s job `job`, which `make` works out, in `round`: whether it applied.
async fn change(st: &AppState, owner: &str, job: AiJobId, round: &Round, id: MutationId, make: StepFn) -> Result<bool, ApiError> {
    let make = within(job, round.run, make);
    let since = match &round.way {
        Way::Drive(drive) => return drive.step(maker(owner), id, make).await,
        Way::Here { since } => *since,
    };
    let _direct = match st.drive.route().await {
        Route::Drive(_) => return Ok(false),
        Route::Direct(held) => held,
    };
    // Syncing was turned on since the round began, and the job may be in another device's round now.
    if st.drive.turned_on() != since {
        return Ok(false);
    }
    make_here(st, maker(owner), id, make).await
}

/// Makes `maker`'s change `id`, which `make` works out, here at once: whether there was one to make.
async fn make_here(st: &AppState, maker: Maker, id: MutationId, make: StepFn) -> Result<bool, ApiError> {
    let (now, hub) = (st.clock.now(), st.hub.clone());
    st.db
        .call(move |c| {
            let made = mutate::step(c, &maker.actor(), id, now, make)?;
            Ok(made.map(|r| hub.notify(&r.to)).is_some())
        })
        .await
}

/// Makes `maker`'s change `id`, which has job `job` run and `make` works out: the round it begins, once it is made. Through a
/// drive, however long that takes.
async fn begin(st: &AppState, maker: Maker, id: MutationId, job: AiJobId, make: StepFn) -> Result<Round, ApiError> {
    let _direct = match st.drive.route().await {
        Route::Drive(drive) => {
            // As `start_synced` has it.
            st.db.call(move |c| Ok(c.execute("INSERT INTO sync_runs (run, job_id) VALUES (?1, ?2)", params![id, job])?)).await?;
            let begun = drive.step(maker, id, make).await;
            if begun.is_err() {
                forget(st, id).await;
            }
            return begun.map(|_| Round { run: id, way: Way::Drive(drive) });
        }
        Route::Direct(held) => held,
    };
    make_here(st, maker, id, make).await?;
    Ok(Round { run: id, way: Way::Here { since: st.drive.turned_on() } })
}

/// Whether job `job` is still in `round`, for its call `call` to be done, which begins then as run `run`, `cut` being how it ended
/// should it be cut short.
async fn goes_on(st: &AppState, job: AiJobId, round: &Round, call: RunId, run: RunId, cut: CallState) -> Result<bool, ApiError> {
    if matches!(round.way, Way::Here { since } if st.drive.turned_on() != since) {
        return Ok(false);
    }
    let round = round.run;
    st.db
        .call(move |c| {
            let on = store::in_round(c, job, round)?;
            if on {
                store::begin_call(c, round, call, run, &cut)?;
            }
            Ok(on)
        })
        .await
}

/// `make`, while job `job` is in round `run`: so that a round's late answer does not count in one
/// started since, after the job was deleted and that undone, say.
fn within(job: AiJobId, run: MutationId, make: StepFn) -> StepFn {
    Box::new(move |c, actor, now| if store::in_round(c, job, run)? { make(c, actor, now) } else { Ok(None) })
}

/// Job `job`, waiting, being organized.
fn starting(job: AiJobId) -> StepFn {
    Box::new(move |c, actor, now| mutate::started(c, actor, job, now))
}

/// Job `job`, running, failed for `why`.
fn failing(job: AiJobId, why: String) -> StepFn {
    Box::new(move |c, actor, now| mutate::failed(c, actor, job, JobState::Running, &why, now))
}

/// Forgets round `run`, over. Should that fail, the next start of the app ends it again, to no effect.
async fn forget(st: &AppState, run: MutationId) {
    // The error is logged as it is made.
    let _ = st
        .db
        .call(move |c| {
            store::forget_calls(c, run)?;
            Ok(c.execute("DELETE FROM sync_runs WHERE run = ?1", [run])?)
        })
        .await;
}

/// What `f` gives, and how long it took.
async fn timed<T>(f: impl Future<Output = T>) -> (T, Duration) {
    let began = Instant::now();
    (f.await, began.elapsed())
}

/// How a job ended.
#[derive(Debug)]
enum Ended {
    Done,
    Failed,
    /// It was deleted, or is no longer being organized for some other reason: what was organized
    /// for it is thrown away.
    Dropped,
}

/// What a job's model was shown, to read its answer by.
enum Shown {
    Organize(Box<organize::Shown>),
    Tidy(Box<tidy::Shown>),
    Recap,
}

/// What a job's model answered: tasks, with the refs of the attachments each lists; or suggestions; and with either what plugins
/// are to do.
enum Answer {
    Tasks(Vec<OrganizedTask>, Box<organize::Shown>, Option<Handed>),
    Suggestions(Vec<Suggestion>, Option<ForPlugins>),
    Report(String),
}

impl Answer {
    /// Whether plugins are to do something of it at once.
    fn begins(&self) -> bool {
        match self {
            Self::Tasks(_, _, handed) => handed.as_ref().is_some_and(Handed::begins),
            Self::Suggestions(_, plugins) => plugins.iter().flat_map(|p| &p.calls).any(|c| c.state == CallState::Running),
            Self::Report(_) => false,
        }
    }
}

/// What there is to ask of a job.
struct Asking {
    prompt: llm::Prompt,
    shown: Shown,
    pictures: Vec<organize::PictureFile>,
    /// The plugins its text names, for the second question, with the job and what its user is called.
    plugins: Vec<Mentioned>,
    job: AiJob,
    user: String,
}

/// What there is to ask of `owner`'s job `job`, the model shown pictures with `vision`: none for one no longer being organized, or
/// why it can't be asked.
async fn asking(st: &AppState, owner: &str, job: AiJobId, vision: bool) -> Result<Option<Result<Asking, String>>, ApiError> {
    let owner = owner.to_owned();
    st.db
        .call(move |c| {
            let Some(j) = store::load_job(c, &owner, job)?.filter(|j| j.state == JobState::Running) else { return Ok(None) };
            let snap = store::shown(c, &owner)?;
            // Organizing reads no task's status, for which the board needs the user's day.
            let board = Board::new(&snap, Now::utc(j.created_at), &owner);
            let notes = notes_along(&board, &store::ai_notes(c, &owner)?, j.folder_id);
            let user = board.person(&owner).map_or_else(|| owner.clone(), |p| p.display_name.clone());
            let plugins = if j.kind == JobKind::Recap { Vec::new() } else { actions::mentioned(&snap.plugins, j.text.as_str()) };
            let (prompt, shown, pictures) = match j.kind {
                JobKind::Organize => {
                    let mut attached: Vec<&Attachment> = snap.attachments.iter().filter(|a| a.holder == Holder::Job(j.id)).collect();
                    // Ids are UUIDv7, made as the files were added.
                    attached.sort_by_key(|a| a.id);
                    let styles = snap.prefs.tag_styles.as_ref().map_or(&[][..], |s| s.get());
                    let tags: Vec<&Tag> = tags::used(&snap.tasks, styles).into_iter().map(|(name, _)| name).collect();
                    let kept = snap.prefs.ai_pictures.unwrap_or_default();
                    let (prompt, shown, pictures) = organize::prompt(&j, &board, &tags, notes, &attached, vision, kept);
                    // With no text, the pictures are what there is to organize; a model not shown one
                    // has nothing (docs/ai.md#附件).
                    if j.text.as_str().trim().is_empty() && pictures.is_empty() {
                        return Ok(Some(Err(tr!("无原文，且模型无法识别图片"))));
                    }
                    (prompt, Shown::Organize(Box::new(shown)), pictures)
                }
                JobKind::Tidy => {
                    if !j.tasks.is_empty() && tidy::left(&j, &board).is_empty() {
                        return Ok(Some(Err(tr!("所选事项已不在或已结束"))));
                    }
                    let (prompt, shown, pictures) = tidy::prompt(&j, snap, &owner, notes, vision);
                    (prompt, Shown::Tidy(Box::new(shown)), pictures)
                }
                JobKind::Recap => {
                    // Rather than show the model all there is.
                    if j.recap.as_ref().is_some_and(|r| filter::folders_gone(&board, &r.filter)) {
                        return Ok(Some(Err(tr!("所选文件夹已不在或已归档"))));
                    }
                    (recap::prompt(&j, &snap, &owner, &store::postponements(c, &owner)?), Shown::Recap, Vec::new())
                }
            };
            Ok(Some(Ok(Asking { prompt, shown, pictures, plugins, job: j, user })))
        })
        .await
}

/// What asking a job's model came to: its answer or why there is none, the HTTP status when its API answered one, and the calls made.
#[derive(Default)]
struct Asked {
    status: Option<u16>,
    calls: Vec<usage::Call>,
}

/// Asks the model, and about the plugins the job's text names once more, while the job is in `round`.
async fn answer(
    st: &AppState,
    owner: &str,
    round: MutationId,
    config: Config,
    asking: Asking,
    asked: &mut Asked,
    slot: SemaphorePermit<'_>,
) -> Result<Answer, String> {
    let Asking { mut prompt, shown, pictures, plugins, job, user } = asking;
    let kind = match shown {
        Shown::Organize(_) => usage::Kind::Organize,
        Shown::Tidy(_) => usage::Kind::Tidy,
        Shown::Recap => usage::Kind::Recap,
    };
    let (files, model) = (st.files.clone(), config.model.clone());
    let pictures: Vec<llm::Picture> =
        crate::spawn_blocking(move || pictures.into_iter().map(|p| p.read(&files)).collect::<std::io::Result<_>>())
            .await
            .expect("reading pictures panicked")
            .map_err(|e| {
                tracing::error!(job = %job.id, error = %e, "reading a picture for the model");
                tr!("读取附件中的图片失败")
            })?;
    // For the second question.
    let again = (!plugins.is_empty()).then(|| (config.clone(), pictures.clone()));
    let input = prompt.user.clone();
    prompt.pictures = pictures;
    // A report is Markdown.
    let json = !matches!(shown, Shown::Recap);
    let wrong = |text: &str| match &shown {
        // One a plugin is to do may not hold as a task.
        Shown::Organize(shown) => organize::parse(text, shown).err(),
        Shown::Tidy(shown) if plugins.is_empty() => tidy::parse(text, shown).err(),
        // What plugins do of it may be what wouldn't hold: read once that is known.
        Shown::Tidy(_) => organize::object(text).err(),
        Shown::Recap => recap::parse(text).err(),
    };
    let on = async || {
        let id = job.id;
        st.db.call(move |c| Ok(store::in_round(c, id, round)?)).await.map_err(|e| e.describe())
    };
    let mut doubted = None;
    let reply = loop {
        let at = st.clock.now();
        let (answer, took) = timed(st.ai.api.chat(config.clone(), prompt.clone(), json, TIMEOUT)).await;
        let problem = match (&answer, &shown) {
            (Ok(r), Shown::Organize(shown)) if plugins.is_empty() => {
                let user = owner.to_owned();
                let snap = st.db.call(move |c| Ok(store::shown(c, &user)?)).await.map_err(|e| e.describe())?;
                organize::refused(&Board::new(&snap, mutate::asked(&job), owner), job.folder_id, &r.text, shown, job.created_at)
            }
            (Ok(r), _) => wrong(&r.text),
            (Err(_), _) => None,
        };
        let (spent, error) = match &answer {
            Ok(r) => (r.spent, problem.is_some().then(unusable)),
            Err(f) => (f.spent, Some(f.message.clone())),
        };
        asked.calls.push(usage::Call { at, kind, plugin: None, model: model.clone(), spent, took, error });
        let reply = match (answer, doubted.take()) {
            (Ok(reply), None) => reply,
            (Ok(reply), Some(_)) if problem.is_none() => break reply,
            // Asking once more came to nothing: the first does.
            (_, Some(first)) => break first,
            (Err(f), None) => {
                asked.status = f.status;
                return Err(f.message);
            }
        };
        // Deleted meanwhile, nothing comes of the job: no more is spent on it.
        if asked.calls.len() > 1 || !on().await? {
            break reply;
        }
        if let Some(problem) = problem {
            prompt = organize::again(&prompt, &reply.text, &format!("这个结果用不了：{problem}"));
            continue;
        }
        let doubt = match &shown {
            // What plugins are to do of it isn't told apart yet.
            _ if !plugins.is_empty() => None,
            Shown::Organize(shown) => organize::doubted(&reply.text, shown),
            Shown::Tidy(shown) => tidy::doubted(&reply.text, shown),
            Shown::Recap => None,
        };
        let Some(doubt) = doubt else { break reply };
        prompt = organize::again(&prompt, &reply.text, &doubt);
        doubted = Some(reply);
    };
    // Not held as plugins are at work: they may ask a model too.
    drop(slot);
    let hand = async |first: First| -> Result<Option<Handed>, String> {
        let Some((config, pictures)) = again else { return Ok(None) };
        if !on().await? {
            return Ok(None);
        }
        let held = actions::held(st, owner, &plugins).await;
        let question = actions::prompt(job.text.as_str(), job.local_time.as_str(), &user, &first, &plugins, &held);
        let _slot = st.ai.slots.acquire().await.expect("the semaphore stays open");
        let (handed, calls) = actions::ask(st, config, question, pictures, &plugins, kind).await;
        asked.calls.extend(calls);
        handed.map(|h| (!h.is_empty()).then_some(h)).map_err(|e| {
            let names = plugins.iter().map(|p| format!("“{}”", p.name)).collect::<Vec<_>>().join(&tr!("、"));
            tr!("判断是否使用插件{{plugins}}失败：{{error}}", plugins = names, error = e)
        })
    };
    match shown {
        Shown::Organize(shown) => {
            let tasks = organize::parse(&reply.text, &shown)?;
            let handed = hand(First::Added { tasks: actions::listed(&reply.text, "tasks") }).await?;
            Ok(Answer::Tasks(tasks, shown, handed))
        }
        Shown::Tidy(shown) => {
            let said = actions::listed(&reply.text, "suggestions");
            let first = First::Tidied { tasks: tidy::open_tasks(&input), suggestions: said.clone() };
            // Read once it is known what of it plugins do, which may be what wouldn't hold.
            match hand(first).await? {
                None => Ok(Answer::Suggestions(tidy::parse(&reply.text, &shown)?, None)),
                Some(handed) => {
                    let (suggestions, plugins) = handed.over_tidying(&reply.text, &said, &shown)?;
                    Ok(Answer::Suggestions(suggestions, Some(plugins)))
                }
            }
        }
        Shown::Recap => recap::parse(&reply.text).map(Answer::Report),
    }
}

/// Asks the model and adds what it answers, or keeps its suggestions, or fails the job; what plugins are to do of it at once, done.
async fn organize(st: AppState, turn: Turn, job: AiJobId, config: Config, round: Round) {
    let slot = st.ai.slots.acquire().await.expect("the semaphore stays open");
    let began = Instant::now();
    let mut asked = Asked::default();
    let outcome = match asking(&st, &turn.owner, job, config.vision).await {
        Ok(None) => return,
        Ok(Some(Err(message))) => Err(message),
        Ok(Some(Ok(asking))) => answer(&st, &turn.owner, round.run, config, asking, &mut asked, slot).await,
        Err(e) => Err(e.describe()),
    };
    let status = if outcome.is_ok() { Some(200) } else { asked.status };
    let begun = outcome.as_ref().is_ok_and(Answer::begins);
    // Before the job ends, for the calls of one that has to be there. A failure to keep them is logged as it is made: the job goes on.
    let fine = asked.calls.iter().all(|c| c.error.is_none());
    let (owner, now) = (turn.owner.clone(), st.clock.now());
    let keep = move |c: &mut _| Ok(asked.calls.iter().map(|call| usage::record(c, &owner, call, now)).collect::<Result<Vec<_>, _>>()?);
    let kept = st.db.call(keep).await.unwrap_or_default();
    let ended = finish(&st, &turn.owner, job, outcome, &round).await;
    // Answered, the job failed for the answer: unreadable, or not to be added, its plan making a cycle
    // say. Not with the job's reason, which may name the tasks in it.
    if matches!(ended, Ok(Ended::Failed))
        && fine
        && let Some(&id) = kept.first()
    {
        let _ = st.db.call(move |c| Ok(usage::failed(c, id, &unusable())?)).await;
    }
    let went = ended.ok();
    tracing::info!(job = %job, ended = ?went, status, ms = began.elapsed().as_millis(), "ai job");
    let mut over = went.is_some();
    if begun && matches!(went, Some(Ended::Done)) {
        // Why one isn't done is with it; a failure to keep that is logged as it is made.
        over = actions::carry_out(&st, &turn.owner, job, &round, None).await.is_ok();
    }
    if over {
        forget(&st, round.run).await;
    }
}

/// Why a call is said to have failed when the model's answer could not be used (docs/ai.md#用量).
fn unusable() -> String {
    tr!("模型的回复不符合要求")
}

/// Ends a job being organized in `round`: its tasks added and the job deleted, in one change, or left
/// with what it asks of tasks there are, or of plugins; a tidying ready, with its suggestions; a recap ready, with its
/// report; or the job failed.
async fn finish(st: &AppState, owner: &str, job: AiJobId, outcome: Result<Answer, String>, round: &Round) -> Result<Ended, ApiError> {
    let id = MutationId(Uuid::now_v7());
    let failure = match outcome {
        Err(message) => message,
        Ok(Answer::Suggestions(suggestions, plugins)) => {
            let begins = plugins.iter().flat_map(|p| &p.calls).any(|c| c.state == CallState::Running);
            let ready: StepFn = Box::new(move |c, actor, now| {
                let state = if begins { JobState::Running } else { JobState::Ready };
                let ready = |j| AiJob { state, suggestions: (!begins).then(|| suggestions.clone()), plugins: plugins.clone(), ..j };
                Ok(mutate::job_change(c, actor, job, JobState::Running, ready, now)?.map(|(_, done)| (Vec::new(), done)))
            });
            return Ok(if change(st, owner, job, round, id, ready).await? { Ended::Done } else { Ended::Dropped });
        }
        Ok(Answer::Report(report)) => {
            let ready: StepFn = Box::new(move |c, actor, now| {
                Ok(mutate::report_written(c, actor, job, report.clone(), now)?.map(|done| (Vec::new(), done)))
            });
            return Ok(if change(st, owner, job, round, id, ready).await? { Ended::Done } else { Ended::Dropped });
        }
        Ok(Answer::Tasks(tasks, shown, handed)) => {
            let add: StepFn = Box::new(move |c, actor, now| added(c, actor, job, &tasks, handed.as_ref(), &shown, now));
            match change(st, owner, job, round, id, add).await {
                Ok(added) => return Ok(if added { Ended::Done } else { Ended::Dropped }),
                Err(e) if e.code() == "internal" => return Err(e),
                // Nothing of the plan is kept.
                Err(e) => e.describe(),
            }
        }
    };
    let failed = change(st, owner, job, round, MutationId(Uuid::now_v7()), failing(job, failure)).await?;
    Ok(if failed { Ended::Failed } else { Ended::Dropped })
}

/// The tasks job `job`'s model answered added, the job's attachments put under them, and the job deleted; when plugins are to do
/// some of it, the job with that, and with the tasks that would be in its place. Nothing when it is gone or no longer being
/// organized.
fn added(
    c: &Connection,
    actor: &Actor,
    job: AiJobId,
    answer: &[OrganizedTask],
    handed: Option<&Handed>,
    shown: &organize::Shown,
    now: i64,
) -> Result<Option<(Vec<Op>, Done)>, ApiError> {
    let owner = actor.user;
    let Some(j) = store::load_job(c, owner, job)?.filter(|j| j.state == JobState::Running) else { return Ok(None) };
    let snap = store::shown(c, owner)?;
    let local = asked(&j);
    let mut ops = Vec::new();
    let mut instead = Vec::new();
    // The tasks made, by their places in the answer.
    let mut ids: Vec<Option<TaskId>> = vec![None; answer.len()];
    let dropped = handed.map(|h| h.dropped("task-")).unwrap_or_default();
    let board = Board::new(&snap, local.clone(), owner);
    let plan = |at: Vec<usize>| {
        if at.is_empty() {
            return Ok(None);
        }
        let gone: Vec<_> = (0..ids.len()).filter(|i| !at.contains(i)).map(|i| &answer[i]).collect();
        let tasks: Vec<_> = at.iter().map(|&i| answer[i].without(&gone)).collect();
        organize::plan(&board, j.folder_id, &tasks, shown, j.created_at, j.reminders.as_ref()).map(|plan| Some((at, plan)))
    };
    let kept: Vec<usize> = (0..ids.len()).filter(|i| !dropped.contains(i)).collect();
    // One that isn't to be, a plugin having it, may not hold as a task: the others are made all the same.
    let planned = plan((0..ids.len()).collect()).or_else(|e| if dropped.is_empty() { Err(e) } else { plan(kept.clone()) })?;
    if let Some((at, mut plan)) = planned {
        for (&i, &id) in at.iter().zip(&plan.ids) {
            ids[i] = Some(id);
        }
        let taken: HashSet<TaskId> = dropped.iter().filter_map(|&i| ids.get(i).copied().flatten()).collect();
        if let Some(first) = kept.first().and_then(|&i| ids[i]) {
            plan.first = first;
        }
        let holders: Vec<Op> = snap
            .attachments
            .iter()
            .filter(|a| a.holder == Holder::Job(job))
            .filter_map(|a| match plan.holder(a.id, shown) {
                Some(task) => Some(Op::AttachmentUpdate { id: a.id, name: None, task_id: Some(task), job_id: None }),
                // One not to be kept goes with the job.
                None => handed.is_none().then_some(Op::AttachmentDelete { id: a.id }),
            })
            .collect();
        (instead, ops) = plan.ops.into_iter().chain(holders).partition(|op| match op {
            Op::TaskCreate(t) => taken.contains(&t.id),
            Op::DepAdd { before, after } => taken.contains(before) || taken.contains(after),
            Op::AttachmentUpdate { task_id: Some(task), .. } => taken.contains(task),
            _ => false,
        });
    }
    let mut steps = Vec::new();
    if let Some(h) = handed {
        let calls =
            h.calls(true, |id| id.strip_prefix("task-")?.parse::<usize>().ok()?.checked_sub(1).and_then(|i| ids.get(i).copied().flatten()));
        let begins = h.begins();
        let after = AiJob {
            state: if begins { JobState::Running } else { JobState::Ready },
            suggestions: (!begins).then(Vec::new),
            plugins: Some(ForPlugins { calls, instead, cannot: h.cannot.clone() }),
            ..j.clone()
        };
        steps.push(JobStep::Changed { before: Box::new(j), after: Box::new(after) });
    } else {
        ops.push(Op::AiJobDelete { id: job, if_updated_at: None });
    }
    let done = mutate::run_then(c, actor, &ops, steps, now, &local)?;
    Ok(Some((ops, done)))
}

// The API.

/// A device keeping its settings to itself hands them over for one job, which starts at once. They
/// stay in memory only for as long as it takes.
pub async fn run(
    State(st): State<AppState>,
    auth: Auth,
    Path(id): Path<String>,
    Json(config): Json<Config>,
) -> Result<StatusCode, ApiError> {
    auth.require_device()?;
    let id =
        Uuid::parse_str(&id).ok().and_then(|u| AiJobId::try_from(u).ok()).ok_or_else(|| ApiError::not_found(tr!("AI 整理请求不存在")))?;
    let config = checked(config)?;
    let turn = st.ai.claim(&auth.user_id).ok_or_else(|| ApiError::conflict(tr!("正在整理另一条请求，请稍后重试")))?;
    if start(&st, turn, id, config).await? {
        Ok(StatusCode::ACCEPTED)
    } else {
        Err(ApiError::conflict(tr!("这条请求不在等待整理")))
    }
}
