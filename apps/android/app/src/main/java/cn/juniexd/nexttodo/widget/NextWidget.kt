package cn.juniexd.nexttodo.widget

import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.itemsIndexed
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ColumnScope
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.TextDecoration
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import cn.juniexd.nexttodo.AppActivity
import cn.juniexd.nexttodo.Changes
import cn.juniexd.nexttodo.Language
import cn.juniexd.nexttodo.Occurrence
import cn.juniexd.nexttodo.QuickAddActivity
import cn.juniexd.nexttodo.Server
import cn.juniexd.nexttodo.R
import cn.juniexd.nexttodo.forUser
import cn.juniexd.nexttodo.upperFirst
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/** A widget's background, with `content` over it. An image, which rounds it before Android 12 too, where
 * Glance's corners do nothing; from 12 on, they also clip what is drawn over it. The image's alpha makes
 * it translucent: a tint takes that of the image, whatever its own. */
@Composable
internal fun Card(content: @Composable ColumnScope.() -> Unit) {
    val colors = LocalColors.current
    Box(GlanceModifier.fillMaxSize().cornerRadius(R.dimen.widget_radius)) {
        Image(
            ImageProvider(R.drawable.widget_card),
            null,
            alpha = colors.opacity,
            modifier = GlanceModifier.fillMaxSize(),
            contentScale = ContentScale.FillBounds,
            colorFilter = ColorFilter.tint(colors.background),
        )
        Column(GlanceModifier.fillMaxSize(), content = content)
    }
}

private val TaskKey = ActionParameters.Key<String>("task")
private val TitleKey = ActionParameters.Key<String>("title")

/** The time the widget shows, as JSON, should the task repeat. */
private val OccurrenceKey = ActionParameters.Key<String>("occurrence")

/** Opens the app at `nexttodo://…`, which the web app reads (`apps/web/src/mobile/links.ts`). */
internal fun open(context: Context, url: String) =
    actionStartActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url), context, AppActivity::class.java))

/** Opens the quick add card: what is added goes `into` that folder, where the card has it by default, due `on` a day, at a
 * time `at` on it; or is for the `page` of a filter to list. */
internal fun quickAdd(context: Context, into: String?, on: LocalDate? = null, at: LocalTime? = null, page: Page? = null): Action {
    val intent = Intent(context, QuickAddActivity::class.java)
    into?.let { intent.putExtra(QuickAddActivity.INTO, it) }
    page?.let { intent.putExtra(QuickAddActivity.FILTER, it.id) }
    on?.let { intent.putExtra(QuickAddActivity.ON, it.toString()) }
    at?.let { intent.putExtra(QuickAddActivity.AT, it.toString()) }
    return actionStartActivity(intent)
}

/** The home-screen widget: what can be done now. See docs/android/widgets.md#小组件. */
class NextWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Single

    override val previewSizeMode = previewAt(300.dp, 170.dp)

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val widget = GlanceAppWidgetManager(context).getAppWidgetId(id)
        val changes = Widget.changes(context, widget)
        // Glance keeps a session going for a while after an update or a tap, and updates during it
        // only recompose: what to show is read here, again on every change.
        val first = Widget.firstShown(context, widget) { Widget.shown(context, widget) }
        provideContent {
            val shown = Owed.shown(widget, first, changes)
            CompositionLocalProvider(LocalColors provides Colors(shown.look, shown.palettes)) { AtItsSize(widget) { Content(shown.speaking, shown) } }
        }
    }

    override suspend fun providePreview(context: Context, widgetCategory: Int) = provideContent {
        val shown = Sample.shown(context)
        CompositionLocalProvider(LocalColors provides Colors(shown.look, shown.palettes)) { Content(shown.speaking, shown) }
    }
}

/** Lower than this, a task takes a line, its folder left out: on most home screens, under three rows,
 * which the 4×2 the widget starts as is. So does it at any height with tasks in their folders' colours. */
internal val COMPACT_BELOW = 260.dp

/** Narrower than this, two cells on most phones, the title has the line to itself: what is to its
 * right would leave it a character or two. */
internal val NARROW_BELOW = 220.dp

/** Narrower than this, a cell on most phones and two on some, a row is the title alone, which opens the
 * task: a deadline would leave the title nothing; nor does a header fit. */
internal val TINY_BELOW = 130.dp

/** Narrower than this, a cell, a title leaves two or three characters: too few to tell which task a
 * circle would complete. Not `TINY_BELOW`: Android has two cells about 130dp across, some home screens
 * less (#44). */
private val NO_CIRCLE_BELOW = 100.dp

/** How far the content keeps from the widget's sides, and from its top. Inside what is tapped there:
 * the widget leaves no gap, which HyperOS's launcher would give to whichever action it picks
 * (docs/android/widgets.md#小组件). */
internal val EDGE = 14.dp
internal val TOP = 10.dp

/** Below the header. */
internal val UNDER_HEADER = 4.dp

@Composable
private fun Content(context: Context, shown: Shown) {
    val now = shown.now
    val look = shown.look
    val tiny = LocalSize.current.width < TINY_BELOW
    val compact = tiny || look.oneLine(LocalSize.current.height < COMPACT_BELOW || LocalColors.current.byFolder(shown.items.map { it.folder }))
    val narrow = LocalSize.current.width < NARROW_BELOW
    val circle = LocalSize.current.width >= NO_CIRCLE_BELOW
    val adds = shown.page?.adds != false
    val home = open(context, shown.opens)
    val rows = shown.items.map { Said(context, it, now, shown.countdown.of(it.dueTags), compact, narrow, tiny) }
    val lines = titleLines(
        rows.mapIndexed { i, said -> said.row(context, circle, i == 0, look.scale, LocalColors.current) } + listOfNotNull(moreRow(context, shown.more, look.scale)),
        LocalSize.current.height - headerHeight(look, look.add && adds),
        look.scale,
    )
    Card {
        Header(context, look, shown.title ?: context.getString(R.string.next_widget_name), home, actionRunCallback<RefreshAction>(), if (adds) quickAdd(context, shown.switch.into, page = shown.page) else null, shown.switch)
        when {
            !shown.signedIn -> Note(context.getString(R.string.open_to_sign_in), open(context, "nexttodo://home"))
            shown.switch.picking -> Folders(context, shown.switch, look.scale)
            shown.items.isEmpty() && shown.more == 0 -> Note(context.getString(shown.nothing), home)
            // Under the list, all the rest of the widget, so that a tap below the last task opens the app:
            // beside the list rather than around it, whose actions it would take.
            else -> Box(GlanceModifier.defaultWeight().fillMaxWidth()) {
                Box(GlanceModifier.fillMaxSize().clickable(home)) {}
                LazyColumn(GlanceModifier.fillMaxWidth()) {
                    itemsIndexed(rows) { i, said -> TaskItem(context, said, lines[i], i == 0, (said.item.id to said.item.occurrence) in shown.ticked, circle, look.scale) }
                    if (shown.more > 0) item { More(context, shown.more, shown.items.isEmpty(), if (circle) CIRCLE else 0.dp, look.scale, home) }
                }
            }
        }
    }
}

/** A line between tasks, from where the titles start, `indent` in, as in the app's lists. */
@Composable
internal fun Divider(indent: Dp = CIRCLE) {
    Box(GlanceModifier.fillMaxWidth().padding(start = indent)) {
        Spacer(GlanceModifier.fillMaxWidth().height(1.dp).background(LocalColors.current.divider))
    }
}

/** What a row says of task `item`, `compact` on a line, its folder left out, else on two: `tiny`, the title alone;
 * `narrow`, on a line, its deadline short and nothing else. */
private class Said(context: Context, val item: Item, now: LocalDateTime, countdown: Boolean, val compact: Boolean, narrow: Boolean, private val tiny: Boolean) {
    // Not when catching up left it due today still: today's time is to do (docs/design/repeat.md#重复).
    val doneToday = item.lastDone == now.toLocalDate() && item.due?.date?.isAfter(now.toLocalDate()) == true
    val step = item.step?.takeIf { !narrow }

    /** Its own deadline is later than that of a task after it. */
    val late = context.getString(R.string.later_than_follow_up).takeIf { item.due != null && item.dueBy != null && !(compact && narrow) }
    val overdue = (item.due ?: item.dueBy)?.overdue(now) == true
    val today = (item.due ?: item.dueBy)?.today(now) == true
    val badges = if (tiny) emptyList() else item.badges

    /** Beside the title on a line, or under it: its folder, unless on a line, where it gives way to the title; that it is
     * done for today; and its own deadline, or else that of a task after it it is to make (docs/design/dates.md#后续的截止). */
    val meta: String? = when {
        compact && tiny -> null
        compact && narrow -> item.due?.shortLabel(context, now, countdown)?.upperFirst() ?: item.dueBy?.let { context.getString(R.string.follow_up_due, it.shortLabel(context, now, countdown)) }
        else -> {
            val due = item.due?.label(context, now, countdown)?.upperFirst() ?: item.dueBy?.let { context.getString(R.string.follow_up_due, it.label(context, now, countdown)) }
            listOfNotNull(item.folder.takeIf { it != "/" && !compact }?.let(::folderName), context.getString(R.string.done_today).takeIf { doneToday }, due).joinToString(" · ").ifEmpty { null }
        }
    }

    /** What is not the title's of its line but for its badges, `indent` in. */
    fun beside(context: Context, indent: Dp, scale: Float, colors: Colors): Dp {
        val plain = colors.face()
        val step = EDGE * 2 + indent + taken(context, step, 6.dp, scale, plain)
        return if (compact) step + taken(context, meta, 8.dp, scale, plain) + taken(context, late, 6.dp, scale, colors.face(colors.medium)) else step
    }

    /** The row as it is laid out, with a `circle` or not. */
    @Composable
    fun row(context: Context, circle: Boolean, first: Boolean, scale: Float, colors: Colors): ListRow {
        val beside = beside(context, if (circle) CIRCLE else 0.dp, scale, colors)
        return taskRow(context, item.title, beside + badgesWide(context, badges, beside, scale), !compact && (meta != null || late != null), SPACE(compact) * scale, circle, first, scale, colors.face())
    }

    companion object {
        /** The space over and under what a row says. */
        @Suppress("FunctionName")
        fun SPACE(compact: Boolean) = if (compact) 7.dp else 8.dp
    }
}

/** The row `More` is, should there be one. */
@Composable
private fun moreRow(context: Context, more: Int, scale: Float) =
    if (more > 0) ListRow(textLine(context, 13f * scale, LocalColors.current.face()) + 16.dp * scale + 1.dp) else null

/** A task, its title on up to `lines`; one `ticked` off is shown done, while it is being completed. The circle completes it;
 * the rest of the item, the line above it too, opens it. The two are side by side in the tree, the circle
 * drawn over the start of the other, which comes first and leaves no gap: HyperOS's launcher takes a
 * tap on a clickable with another inside as a tap on the inner one, and a tap on none as a tap on
 * the first in the item. In the narrowest, not `circle`, it has no circle. */
@Composable
private fun TaskItem(context: Context, said: Said, lines: Int, first: Boolean, ticked: Boolean, circle: Boolean, scale: Float) {
    val item = said.item
    val colors = LocalColors.current
    val indent = if (circle) CIRCLE else 0.dp
    Box(GlanceModifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
        Column(GlanceModifier.fillMaxWidth().padding(horizontal = EDGE).clickable(open(context, "nexttodo://task/${item.id}"))) {
            if (!first) Divider(indent)
            val title = TextStyle(
                // Done for today, or not to be done yet, fainter, as in the app.
                color = if (ticked) colors.done else if (said.doneToday || item.waiting) colors.secondary else colors.text,
                fontSize = TITLE_SIZE.sp * scale,
                textDecoration = if (ticked) TextDecoration.LineThrough else null,
                fontFamily = colors.font,
            )
            val metaStyle = TextStyle(color = if (said.overdue) colors.overdue else if (said.today) colors.today else colors.secondary, fontSize = 12.sp * scale, fontFamily = colors.font)
            val lateStyle = TextStyle(color = colors.today, fontSize = 12.sp * scale, fontWeight = colors.medium, fontFamily = colors.font)
            val stepStyle = TextStyle(color = colors.secondary, fontSize = 12.sp * scale, fontFamily = colors.font)
            Column(GlanceModifier.fillMaxWidth().padding(start = indent, top = Said.SPACE(said.compact) * scale, bottom = Said.SPACE(said.compact) * scale)) {
                // What is beside the title whole, however long that is.
                Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(item.title, GlanceModifier.defaultWeight(), style = title, maxLines = lines)
                    said.step?.let { Text(it, GlanceModifier.padding(start = 6.dp), style = stepStyle, maxLines = 1) }
                    if (said.badges.isNotEmpty()) TitleBadges(said.badges, said.beside(context, indent, scale, colors), scale)
                    if (said.compact) {
                        said.meta?.let { Text(it, GlanceModifier.padding(start = 8.dp), style = metaStyle, maxLines = 1) }
                        said.late?.let { Text(it, GlanceModifier.padding(start = 6.dp), style = lateStyle, maxLines = 1) }
                    }
                }
                // The warning at the end, as the step above it, however long the folder.
                if (!said.compact && said.late != null) {
                    Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(said.meta.orEmpty(), GlanceModifier.defaultWeight(), style = metaStyle, maxLines = 1)
                        Text(said.late, GlanceModifier.padding(start = 6.dp), style = lateStyle, maxLines = 1)
                    }
                } else if (!said.compact && said.meta != null) Text(said.meta, style = metaStyle, maxLines = 1)
            }
        }
        if (circle && item.waiting) Dashed() else if (circle) Tick(context, item.id, item.title, item.folder, item.occurrence, ticked)
    }
}

/** The badges plugins put right after a task's title (docs/design/plugins/runtime.md), as the app's: each its text in its
 * colour on a faint ground of it, rounded from Android 12; after a title taking the rest of the line, at its end. Those
 * that fit in their order in half of what the title has with them, the widget's width but what the rest of the line
 * takes, `beside`, as the app cuts them off; in a row of their own, the title's drawing ten at most. */
@Composable
internal fun TitleBadges(badges: List<Badge>, beside: Dp, scale: Float) {
    val colors = LocalColors.current
    val fit = fitting(LocalContext.current, badges, (LocalSize.current.width - beside) / 2, scale, colors.face(colors.medium))
    if (fit.isEmpty()) return
    Row(verticalAlignment = Alignment.CenterVertically) {
        for (b in fit) {
            Spacer(GlanceModifier.width(BADGE_SPACE))
            Text(
                b.text,
                GlanceModifier.background(colors.badgeGround(b.color)).cornerRadius(5.dp).padding(horizontal = 6.dp * scale, vertical = 1.dp),
                style = TextStyle(color = colors.badge(b.color), fontSize = 12.sp * scale, fontWeight = colors.medium, fontFamily = colors.font),
                maxLines = 1,
            )
        }
    }
}

private val BADGE_SPACE = 6.dp

/** How wide `TitleBadges` is. */
@Composable
internal fun badgesWide(context: Context, badges: List<Badge>, beside: Dp, scale: Float): Dp {
    val face = LocalColors.current.let { it.face(it.medium) }
    return fitting(context, badges, (LocalSize.current.width - beside) / 2, scale, face).fold(0.dp) { sum, b -> sum + badgeWide(context, b, scale, face) }
}

private fun badgeWide(context: Context, b: Badge, scale: Float, face: Typeface) = taken(context, b.text, BADGE_SPACE + 12.dp * scale, scale, face)

/** Of `badges`, those that fit in `room` in their order, as drawn in `face`, each with its space before; five at most,
 * a row drawing ten. */
private fun fitting(context: Context, badges: List<Badge>, room: Dp, scale: Float, face: Typeface): List<Badge> {
    var left = room
    val fit = mutableListOf<Badge>()
    for (b in badges.take(5)) {
        left -= badgeWide(context, b, scale, face)
        if (left < 0.dp) break
        fit += b
    }
    return fit
}

/** What text `text`, should there be one, takes of a line drawn at 12sp × `scale` in `face`, `space` before it: as wide
 * as a TextView makes itself, in whole pixels. */
internal fun taken(context: Context, text: String?, space: Dp, scale: Float, face: Typeface): Dp =
    if (text == null) 0.dp else space + wide(context, text, 12f * scale, face)

/** The circle at the start of a task's row, drawn over the start of what opens it, in the colours of
 * its `folder`: it completes the task, its time `occurrence` should it repeat; `ticked` off, it shows
 * it done while that goes on. */
@Composable
internal fun Tick(context: Context, task: String, title: String, folder: String, occurrence: Occurrence?, ticked: Boolean) {
    val (mark, onMark) = LocalColors.current.mark(folder)
    if (ticked) {
        Box(GlanceModifier.width(EDGE + 26.dp).height(26.dp).padding(start = EDGE + 2.dp, top = 2.dp, end = 2.dp, bottom = 2.dp)) {
            Image(ImageProvider(R.drawable.ic_widget_dot), context.getString(R.string.done), GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(mark))
            Image(ImageProvider(R.drawable.ic_widget_tick), null, GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(onMark))
        }
    } else {
        val complete = listOfNotNull(TaskKey to task, TitleKey to title, occurrence?.let { OccurrenceKey to it.json().toString() })
        // Larger than the circle, from the widget's side up to where the title starts, to be easy to
        // hit; round at the ends, for its ripple.
        Box(
            GlanceModifier.width(EDGE + CIRCLE).height(CIRCLE).padding(start = EDGE).cornerRadius(CIRCLE / 2).clickable(actionRunCallback<CompleteAction>(actionParametersOf(*complete.toTypedArray()))),
            contentAlignment = Alignment.CenterStart,
        ) {
            Image(ImageProvider(R.drawable.ic_widget_check), context.getString(R.string.mark_done), GlanceModifier.size(26.dp).padding(2.dp), colorFilter = ColorFilter.tint(mark))
        }
    }
}

/** In place of `Tick`, a circle not to be tapped, in dashes, of a task that can't be done yet or a later time of a repeating
 * one: a tap there opens the task, as on the rest of the line. */
@Composable
internal fun Dashed() = Circle(R.drawable.ic_widget_dashed, LocalColors.current.rail)

@Composable
internal fun Circle(image: Int, tint: ColorProvider) {
    Box(GlanceModifier.width(EDGE + CIRCLE).height(CIRCLE).padding(start = EDGE), contentAlignment = Alignment.CenterStart) {
        Image(ImageProvider(image), null, GlanceModifier.size(26.dp).padding(2.dp), colorFilter = ColorFilter.tint(tint))
    }
}

/** Past the tasks listed, how many more there are, which `opens` the app; `first` when none are listed,
 * all done here say, with no line above it then. `indent` in, as the titles are. */
@Composable
private fun More(context: Context, more: Int, first: Boolean, indent: Dp, scale: Float, opens: Action) {
    val colors = LocalColors.current
    Column(GlanceModifier.fillMaxWidth().padding(horizontal = EDGE).clickable(opens)) {
        if (!first) Divider(indent)
        Text(context.resources.getQuantityString(R.plurals.more, more, more), GlanceModifier.padding(start = indent, top = 8.dp * scale, bottom = 8.dp * scale), style = TextStyle(color = colors.secondary, fontSize = 13.sp * scale, fontFamily = colors.font), maxLines = 1)
    }
}

/** Where the title starts: the circle, and the space after it. */
internal val CIRCLE = 36.dp

/** In place of the list, all the rest of the widget: tapped, it opens the app. */
@Composable
internal fun ColumnScope.Note(text: String, onClick: Action) {
    Text(text, GlanceModifier.defaultWeight().fillMaxWidth().padding(horizontal = EDGE, vertical = 12.dp).clickable(onClick), style = TextStyle(color = LocalColors.current.secondary, fontSize = 14.sp, fontFamily = LocalColors.current.font))
}

/** Marks a task done (docs/android.md#原生发出的改动), and fetches the list again. The task shows as
 * done at once, and stays a moment before it goes, as in the app. */
class CompleteAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val task = parameters[TaskKey]!!
        val occurrence = parameters[OccurrenceKey]?.let { Occurrence.from(JSONObject(it)) }
        val token = Server.token(context) ?: return
        val start = SystemClock.elapsedRealtime()
        Widget.tick(context, task, occurrence, token)
        val outcome = try {
            Changes.complete(context, task, parameters[TitleKey]!!, occurrence).also {
                if (it !is Changes.Outcome.Refused) delay(LINGER_MS - (SystemClock.elapsedRealtime() - start))
            }
        } finally {
            Widget.untick(context, task, token)
        }
        when (outcome) {
            is Changes.Outcome.Refused -> Widget.toast(context, outcome.message)
            // The agenda too, where the task moves on or goes.
            is Changes.Outcome.Sent -> refreshing(context) {
                Widget.refresh(context)
                if (Agenda.placed(context)) Agenda.refresh(context)
            }
            // Offline: it goes later, and the list with it.
            Changes.Outcome.Kept -> {}
        }
    }
}

/** How long a task ticked off stays in the list, as in the app (`apps/web/src/views/marks.tsx`). */
private const val LINGER_MS = 1200L

/** Runs `fetch`, telling the user should it fail. */
internal suspend fun refreshing(context: Context, fetch: suspend () -> Unit) {
    try {
        fetch()
    } catch (e: Exception) {
        val speaking = Language.speaking(context)
        Widget.toast(context, forUser(speaking, speaking.getString(R.string.refreshing), e))
    }
}

class RefreshAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) = refreshing(context) {
        Widget.pull(context, Widget.TAPPED_PULL_MS)
        Widget.refresh(context)
    }
}

class NextWidgetReceiver : WidgetReceiver() {
    override val glanceAppWidget = NextWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        Widget.schedule(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        Widget.unschedule(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != STARTED) return super.onReceive(context, intent)
        Widget.started(context)
        // What is kept says other things now, offline too.
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                redraw(context, Kind.NEXT)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        /** A task in the list has started: see `Widget.refreshAt`. */
        const val STARTED = "cn.juniexd.nexttodo.WIDGET_STARTED"
    }
}
