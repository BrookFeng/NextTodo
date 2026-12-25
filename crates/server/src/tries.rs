//! Wrong passwords, counted in memory (docs/design.md#账号): after so many in a row the next has to wait, longer each
//! time, for none to be found by trying one after another.

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};

use nexttodo_core::tr;

use crate::error::ApiError;

const MINUTE_MS: i64 = 60_000;
/// How many in a row go without a wait: a slip or two, and the passwords one had before.
const FREE: u32 = 5;
/// The longest wait: it is a minute after the last of those, and twice as long after each more.
const LONGEST_MINUTES: i64 = 15;
/// How long after the last one they no longer count.
const KEPT_MS: i64 = 24 * 60 * MINUTE_MS;
/// How many they are counted for at most: names are anyone's to make up.
const MOST: usize = 10_000;

/// Whose password is tried.
#[derive(Clone, PartialEq, Eq, Hash)]
pub enum Whose {
    /// Signing in, by username in lower case, whether an account has it or not: which it is isn't told.
    Name(String),
    /// Signed in, by user ID, to unlock with it or change it: no one who isn't can make them wait.
    User(String),
}

#[derive(Default)]
pub struct Tries(Mutex<HashMap<Whose, Wrong>>);

struct Wrong {
    /// The password's hash they were tried against, none where no account has the name: a new one starts anew.
    hash: Option<String>,
    count: u32,
    last: i64,
}

impl Wrong {
    /// How long after the last the next one waits.
    fn wait_ms(&self) -> i64 {
        self.count.checked_sub(FREE).map_or(0, |more| (1 << more.min(4)).min(LONGEST_MINUTES) * MINUTE_MS)
    }
}

impl Tries {
    /// Whether `whose` password, `hash` where there is one, is right at `now`, as `verify` finds out; or how long it has to
    /// wait to be tried. It counts as a wrong one until then: others tried meanwhile are no way around the wait.
    pub fn check(&self, whose: &Whose, hash: Option<&str>, now: i64, verify: impl FnOnce() -> bool) -> Result<bool, ApiError> {
        self.start(whose, hash, now)?;
        let right = verify();
        if right {
            self.0.lock().unwrap_or_else(PoisonError::into_inner).remove(whose);
        }
        Ok(right)
    }

    fn start(&self, whose: &Whose, hash: Option<&str>, now: i64) -> Result<(), ApiError> {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        // Its last one ahead of the clock, which was set back since, it starts anew: else it would wait for the clock.
        let before = all.get(whose).filter(|w| w.hash.as_deref() == hash && (0..KEPT_MS).contains(&(now - w.last)));
        let left = before.map_or(0, |w| w.last + w.wait_ms() - now);
        if left > 0 {
            let minutes = (left + MINUTE_MS - 1) / MINUTE_MS;
            return Err(ApiError::too_many(tr!("连续输错多次，请 {{count}} 分钟后重试", count = minutes)));
        }
        let count = before.map_or(0, |w| w.count) + 1;
        if all.len() >= MOST && !all.contains_key(whose) {
            // Those with a wait last, for made-up names not to push them out: five tries of each would take longer.
            let least = all.iter().min_by_key(|(_, w)| (w.count >= FREE, w.last)).map(|(whose, _)| whose.clone()).expect("full");
            all.remove(&least);
        }
        all.insert(whose.clone(), Wrong { hash: hash.map(str::to_owned), count, last: now });
        Ok(())
    }
}
