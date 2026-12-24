package cn.juniexd.nexttodo.widget

import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalSize
import androidx.glance.action.ActionParameters
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.itemsIndexed
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import cn.juniexd.nexttodo.R
import cn.juniexd.nexttodo.dateOf
import cn.juniexd.nexttodo.formatDate
import cn.juniexd.nexttodo.hhmm
import cn.juniexd.nexttodo.upperFirst
import java.time.LocalDate
import java.time.LocalDateTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** The home-screen agenda: what is due each of the next days. See docs/android/widgets.md#日程. */
class AgendaWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Single

    override val previewSizeMode = previewAt(300.dp, 170.dp)

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val widget = GlanceAppWidgetManager(context).getAppWidgetId(id)
        val changes = Agenda.changes(context, widget)
        val first = Widget.firstShown { Agenda.shown(context, widget) }
        provideContent {
            val shown by changes.collectAsState(first)
            CompositionLocalProvider(LocalColors provides Colors(shown.look, shown.palettes)) { AtItsSize(widget) { AgendaContent(shown.speaking, shown) } }
        }
    }

    override suspend fun providePreview(context: Context, widgetCategory: Int) = provideContent {
        val shown = Sample.agendas(context)
        CompositionLocalProvider(LocalColors provides Colors(shown.look, shown.palettes)) { AgendaContent(shown.speaking, shown) }
    }
}

@Composable
private fun AgendaContent(context: Context, shown: Agendas) {
    val now = shown.now
    val look = shown.look
    val compact = look.oneLine(LocalSize.current.height < COMPACT_BELOW)
    val narrow = LocalSize.current.width < NARROW_BELOW
    val tiny = LocalSize.current.width < TINY_BELOW
    val calendar = open(context, "nexttodo://calendar")
    val days = shown.days.map { day -> day.date to day.entries.map { EntrySaid(context, it, day.date == null, now, shown.countdown.of(it.tags), compact, narrow, tiny) } }
    val lines = titleLines(
        days.flatMap { (_, entries) -> listOf(dayRow(context, look.scale)) + entries.mapIndexed { i, said -> said.row(context, i == 0, look.scale) } } + listOfNotNull(if (shown.more > 0) agendaMoreRow(context, look.scale) else null),
        LocalSize.current.height - headerHeight(look, false),
        look.scale,
    )
    Card {
        Header(context, look, shown.title ?: context.getString(R.string.agenda_widget_name), calendar, actionRunCallback<AgendaRefreshAction>(), null, shown.switch)
        when {
            !shown.signedIn -> Note(context.getString(R.string.open_to_sign_in), open(context, "nexttodo://home"))
            shown.switch.picking -> Folders(context, shown.switch, look.scale)
            shown.days.isEmpty() && shown.more == 0 -> Note(context.resources.getQuantityString(R.plurals.nothing_due_in_days, Agenda.DAYS, Agenda.DAYS), calendar)
            // Under the list, all the rest of the widget, as in the “接下来” widget.
            else -> Box(GlanceModifier.defaultWeight().fillMaxWidth()) {
                Box(GlanceModifier.fillMaxSize().clickable(calendar)) {}
                LazyColumn(GlanceModifier.fillMaxWidth()) {
                    var at = 0
                    for ((date, entries) in days) {
                        item { DayTitle(context, date, now.toLocalDate(), look.scale) }
                        val first = at + 1
                        itemsIndexed(entries) { i, said -> EntryItem(context, said, lines[first + i], i == 0, look.scale) }
                        at = first + entries.size
                    }
                    if (shown.more > 0) item { AgendaMore(context, shown.more, look.scale) }
                }
            }
        }
    }
}

/** The row `DayTitle` is. */
@Composable
internal fun dayRow(context: Context, scale: Float) = ListRow(textLine(context, 12f * scale, LocalColors.current.face(FontWeight.Bold)) + 10.dp * scale + 2.dp)

/** The row `AgendaMore` is. */
@Composable
internal fun agendaMoreRow(context: Context, scale: Float) = ListRow(textLine(context, 13f * scale, LocalColors.current.face()) + 16.dp * scale)

/** `已逾期` over what is overdue, `今天`, `明天`, then `周日 11月22日`, `Sun, Nov 22`; it opens the calendar. */
@Composable
internal fun DayTitle(context: Context, date: LocalDate?, today: LocalDate, scale: Float) {
    val title = when (date) {
        null -> context.getString(R.string.overdue)
        today -> context.getString(R.string.today)
        today.plusDays(1) -> context.getString(R.string.tomorrow)
        else -> context.getString(R.string.weekday_date, context.formatDate("EEE", date), context.dateOf(date, today))
    }
    val colors = LocalColors.current
    val color = if (date == null) colors.overdue else colors.primary
    Text(
        title,
        GlanceModifier.fillMaxWidth().padding(start = EDGE, end = EDGE, top = 10.dp * scale, bottom = 2.dp).clickable(open(context, "nexttodo://calendar")),
        style = TextStyle(color = color, fontSize = 12.sp * scale, fontWeight = FontWeight.Bold, fontFamily = colors.font),
        maxLines = 1,
    )
}

/** What a row says of a task due on its day: when; an `overdue` one, which day, short when `narrow`; under its title, its
 * folder, unless `compact`; `tiny`, the title alone. */
private class EntrySaid(context: Context, val entry: Entry, overdue: Boolean, now: LocalDateTime, countdown: Boolean, val compact: Boolean, narrow: Boolean, tiny: Boolean) {
    val time = when {
        tiny -> null
        overdue -> (if (narrow) entry.due.shortLabel(context, now, countdown) else entry.due.label(context, now, countdown)).upperFirst()
        else -> entry.due.timeLabel(context, now, narrow)
    }
    val later = context.getString(R.string.a_later_time).takeIf { entry.later && !narrow }

    // A later time is due when the one now is done: it is late only by that one, which is not its own.
    val late = !entry.later && entry.due.overdue(now)
    val badges = if (tiny) emptyList() else entry.badges
    val folder = entry.folder.takeIf { !compact && it != "/" }?.let(::folderName)

    /** What is not the title's of its line but for its badges. */
    fun beside(context: Context, scale: Float, colors: Colors) = EDGE * 2 + taken(context, later, 6.dp, scale, colors.face()) + taken(context, time, 8.dp, scale, colors.face())

    @Composable
    fun row(context: Context, first: Boolean, scale: Float): ListRow {
        val colors = LocalColors.current
        val beside = beside(context, scale, colors)
        return taskRow(context, entry.title, beside + badgesWide(context, badges, beside, scale), folder != null, entrySpace(compact) * scale, false, first, scale, colors.face())
    }
}

/** The space over and under what a row says. */
internal fun entrySpace(compact: Boolean) = if (compact) 6.dp else 8.dp

/** A task due on its day, its title on up to `lines`. It opens the task, the line above it too. */
@Composable
private fun EntryItem(context: Context, said: EntrySaid, lines: Int, first: Boolean, scale: Float) {
    val entry = said.entry
    val colors = LocalColors.current
    Column(GlanceModifier.fillMaxWidth().padding(horizontal = EDGE).clickable(open(context, "nexttodo://task/${entry.id}"))) {
        if (!first) Spacer(GlanceModifier.fillMaxWidth().height(1.dp).background(colors.divider))
        val ink = if (entry.mine) colors else colors.theirs
        val title = TextStyle(color = ink.text, fontSize = TITLE_SIZE.sp * scale, fontFamily = colors.font)
        val faint = TextStyle(color = ink.secondary, fontSize = 12.sp * scale, fontFamily = colors.font)
        val timeStyle = TextStyle(color = if (said.late) ink.overdue else ink.secondary, fontSize = 12.sp * scale, fontFamily = colors.font)
        Column(GlanceModifier.fillMaxWidth().padding(vertical = entrySpace(said.compact) * scale)) {
            Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(entry.title, GlanceModifier.defaultWeight(), style = title, maxLines = lines)
                if (said.badges.isNotEmpty()) TitleBadges(said.badges, said.beside(context, scale, colors), scale)
                said.later?.let { Text(it, GlanceModifier.padding(start = 6.dp), style = faint, maxLines = 1) }
                said.time?.let { Text(it, GlanceModifier.padding(start = 8.dp), style = timeStyle, maxLines = 1) }
            }
            said.folder?.let { Text(it, style = faint, maxLines = 1) }
        }
    }
}

/** Past the tasks listed, how many more there are, which opens the calendar. */
@Composable
internal fun AgendaMore(context: Context, more: Int, scale: Float) {
    Text(
        context.resources.getQuantityString(R.plurals.more, more, more),
        GlanceModifier.fillMaxWidth().padding(horizontal = EDGE, vertical = 8.dp * scale).clickable(open(context, "nexttodo://calendar")),
        style = TextStyle(color = LocalColors.current.secondary, fontSize = 13.sp * scale, fontFamily = LocalColors.current.font),
        maxLines = 1,
    )
}

/** With the “接下来” widget's list too while there is a widget that shows which tasks can be done, for
 * the next start in it (`Widget.showsReady`). */
class AgendaRefreshAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) = refreshing(context) {
        Widget.pull(context, Widget.TAPPED_PULL_MS)
        Agenda.refresh(context)
        if (Widget.showsReady(context)) Widget.refresh(context)
    }
}

class AgendaWidgetReceiver : WidgetReceiver() {
    override val glanceAppWidget = AgendaWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        Widget.schedule(context)
        Agenda.placedChanged(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        Widget.unschedule(context)
        Agenda.placedChanged(context)
    }

    /** The alarm `Agenda.redrawAt` set; the phone starting or the app updated, which take it away; the
     * clock or the time zone changed, which move what it was set for; and `Agenda.placedChanged`. */
    override fun onReceive(context: Context, intent: Intent) {
        val alarm = setOf(REDRAW, PLACED, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED)
        if (intent.action !in alarm) return super.onReceive(context, intent)
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                // Turned back across midnight or a deadline, what is drawn is wrong, though the time it holds
                // until is still to come.
                val clock = intent.action == Intent.ACTION_TIME_CHANGED || intent.action == Intent.ACTION_TIMEZONE_CHANGED
                Agenda.redraw(context, anyway = clock || intent.action == PLACED)
                // What has started is told by the clock here too, and the start's alarm was set by it.
                if (clock && Widget.showsReady(context)) Widget.started(context)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        /** For the “日程” and “一周” widgets both. */
        const val REDRAW = "cn.juniexd.nexttodo.AGENDA_REDRAW"
        const val PLACED = "cn.juniexd.nexttodo.AGENDA_PLACED"
    }
}
