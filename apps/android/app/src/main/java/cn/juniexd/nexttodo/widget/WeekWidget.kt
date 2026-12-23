package cn.juniexd.nexttodo.widget

import android.content.Context
import android.util.TypedValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.stringPreferencesKey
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
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.itemsIndexed
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ColumnScope
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextDecoration
import androidx.glance.text.TextStyle
import cn.juniexd.nexttodo.R
import cn.juniexd.nexttodo.hhmm
import cn.juniexd.nexttodo.upperFirst
import cn.juniexd.nexttodo.weekdays
import java.time.LocalDate
import java.time.LocalDateTime

/** The home-screen week: seven days to pick one of, and what is due on it, to tick off. See
 * docs/android/widgets.md#一周. */
class WeekWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Single

    override val previewSizeMode = previewAt(300.dp, 250.dp)

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val widget = GlanceAppWidgetManager(context).getAppWidgetId(id)
        val changes = Agenda.weekChanges(context, widget)
        val first = Widget.firstShown { Agenda.week(context, widget) }
        provideContent {
            val week by changes.collectAsState(first)
            // Past midnight, today again.
            val picked = currentState(PICKED)?.takeIf { currentState(TURNED_ON) == week.now.toLocalDate().toString() }?.let(LocalDate::parse)
            CompositionLocalProvider(LocalColors provides Colors(week.look, week.palettes)) { AtItsSize(widget) { WeekContent(week.speaking, week, picked) } }
        }
    }

    override suspend fun providePreview(context: Context, widgetCategory: Int) = provideContent {
        val week = Sample.week(context)
        CompositionLocalProvider(LocalColors provides Colors(week.look, week.palettes)) { WeekContent(week.speaking, week, null) }
    }
}

/** The day picked, in the widget's own state. */
internal val PICKED = stringPreferencesKey("picked")

internal val DayKey = ActionParameters.Key<String>("day")

@Composable
private fun WeekContent(context: Context, week: Week, picked: LocalDate?) {
    val now = week.now
    val today = now.toLocalDate()
    val day = picked?.takeIf { it in week.days } ?: today
    val look = week.look
    val calendar = open(context, "nexttodo://calendar")
    Card {
        Header(context, look, week.title ?: context.getString(R.string.week_widget_name), calendar, actionRunCallback<AgendaRefreshAction>(), quickAdd(context, week.switch.into, day), week.switch)
        if (!week.signedIn) {
            Note(context.getString(R.string.open_to_sign_in), open(context, "nexttodo://home"))
            return@Card
        }
        if (week.switch.picking) {
            Folders(context, week.switch, look.scale)
            return@Card
        }
        Days(week, day, today, look.scale, { actionRunCallback<PickDayAction>(actionParametersOf(DayKey to it.toString())) })
        DayTasks(context, week, day, Agenda.MOST, calendar, headerHeight(look, look.add) + daysHeight(context, look.scale))
    }
}

/** What is due on `day`, to tick off, `most` of it at most, in the rest of the column, which opens `calendar`: laid out for
 * the room it has, `LocalSize`, `over` it what takes some of its height. Today's starts with what is overdue, in a group of
 * its own, as the agenda's does. */
@Composable
internal fun ColumnScope.DayTasks(context: Context, week: Week, day: LocalDate, most: Int, calendar: Action, over: Dp) {
    val now = week.now
    val today = now.toLocalDate()
    val look = week.look
    val overdue = if (day == today) week.overdue else emptyList()
    val entries = overdue + week.due[day].orEmpty()
    if (entries.isEmpty()) {
        DayTitle(context, day, today, look.scale)
        Note(context.getString(if (day.isBefore(today)) R.string.nothing_open_on_day else R.string.nothing_due_on_day), calendar)
        return
    }
    val shown = entries.take(most)
    // The grey circle of what waits, or of a later time, tells no folder.
    val told = shown.all { it.folder == "/" || it.ready && !it.later } && LocalColors.current.byFolder(shown.map { it.folder })
    val compact = look.oneLine(LocalSize.current.height < COMPACT_BELOW || told)
    val narrow = LocalSize.current.width < NARROW_BELOW
    val said = shown.map { DaySaid(context, it, day, now, week.countdown.of(it.tags), compact, narrow) }
    val (late, due) = said.take(overdue.size) to said.drop(overdue.size)
    val group = @Composable { rows: List<DaySaid> -> if (rows.isEmpty()) emptyList() else listOf(dayRow(context, look.scale)) + rows.mapIndexed { i, r -> r.row(context, i == 0, look.scale) } }
    val lines = titleLines(
        group(late) + group(due) + listOfNotNull(if (entries.size > most) agendaMoreRow(context, look.scale) else null),
        LocalSize.current.height - over,
        look.scale,
    )
    // Under the list, all the rest of the widget, as in the “接下来” widget.
    Box(GlanceModifier.defaultWeight().fillMaxWidth()) {
        Box(GlanceModifier.fillMaxSize().clickable(calendar)) {}
        LazyColumn(GlanceModifier.fillMaxWidth()) {
            if (late.isNotEmpty()) item { DayTitle(context, null, today, look.scale) }
            itemsIndexed(late) { i, it -> DayEntry(context, it, lines[1 + i], i == 0, week.ticked.any(it.entry::same), look.scale) }
            if (due.isNotEmpty()) item { DayTitle(context, day, today, look.scale) }
            val first = 1 + if (late.isEmpty()) 0 else late.size + 1
            itemsIndexed(due) { i, it -> DayEntry(context, it, lines[first + i], i == 0, week.ticked.any(it.entry::same), look.scale) }
            if (entries.size > most) item { AgendaMore(context, entries.size - most, look.scale) }
        }
    }
}

/** How high `Days` is, with dots. */
@Composable
private fun daysHeight(context: Context, scale: Float) = textLine(context, 12f * scale, LocalColors.current.face()) + 40.dp * scale + 4.dp

/** The seven days, side by side, each doing what `pick` gives for it: what day of the week, `五`, `Fri`, or
 * `今`, `Today`; its number, filled in the day `picked`, should there be one; and, with `dots`, a dot for each of up to three tasks due
 * on it, red for one overdue. After a `gutter` as wide as the time grid's hours, should there be one,
 * which opens what its action does. */
@Composable
internal fun Days(week: Week, picked: LocalDate?, today: LocalDate, scale: Float, pick: (LocalDate) -> Action, dots: Boolean = true, gutter: Pair<Dp, Action>? = null) {
    val colors = LocalColors.current
    // Each day from edge to edge of its share of the width, the first and last to the widget's: no gap
    // (see `EDGE`).
    val box = (if (dots) 40.dp else 32.dp) * scale
    val weekdays = week.speaking.weekdays()
    Row(GlanceModifier.fillMaxWidth()) {
        gutter?.let { (width, action) ->
            // Laid out as a day with nothing in it, as tall: what fills the row's height takes all there is.
            Column(GlanceModifier.width(width).padding(vertical = 2.dp).clickable(action)) {
                Text("", style = TextStyle(fontSize = 12.sp * scale, fontFamily = colors.font))
                Spacer(GlanceModifier.height(box))
            }
        }
        for (d in week.days) {
            val chosen = d == picked
            Column(
                GlanceModifier.defaultWeight().padding(horizontal = 2.dp, vertical = 2.dp).clickable(pick(d)),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    if (d == today) week.speaking.getString(R.string.today_in_week) else weekdays[d.dayOfWeek.value - 1],
                    style = TextStyle(color = colors.secondary, fontSize = 12.sp * scale, fontFamily = colors.font),
                )
                Box(GlanceModifier.fillMaxWidth().height(box).padding(top = 2.dp), contentAlignment = Alignment.Center) {
                    if (chosen) Image(ImageProvider(R.drawable.widget_day), null, GlanceModifier.fillMaxSize(), colorFilter = ColorFilter.tint(colors.primary))
                    week.labels[d]?.holiday?.let { Box(GlanceModifier.fillMaxSize().padding(top = 2.dp, end = 2.dp), contentAlignment = Alignment.TopEnd) { HolidayMark(week.speaking, it, chosen, false, scale) } }
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            "${d.dayOfMonth}",
                            style = TextStyle(
                                color = if (chosen) colors.onPrimary else if (d == today) colors.primary else colors.text,
                                fontSize = 15.sp * scale,
                                fontWeight = if (d == today) FontWeight.Bold else FontWeight.Normal,
                                fontFamily = colors.font,
                            ),
                        )
                        if (dots) Row(GlanceModifier.height(7.dp).padding(top = 3.dp)) {
                            week.due[d].orEmpty().take(3).forEachIndexed { i, entry ->
                                if (i > 0) Spacer(GlanceModifier.width(3.dp))
                                val ink = if (entry.mine) colors else colors.theirs
                                val dot = when {
                                    chosen -> colors.onPrimary
                                    !entry.later && entry.due.overdue(week.now) -> ink.overdue
                                    else -> ink.mark(entry.folder).first
                                }
                                Image(ImageProvider(R.drawable.ic_widget_dot), null, GlanceModifier.size(4.dp), colorFilter = ColorFilter.tint(dot))
                            }
                        }
                    }
                }
            }
        }
    }
}

/** 休 or 班, as `holiday` has it, in a circle as the app's (docs/ui/calendar.md#日历); `picked` and `faint`
 * as `Colors.holiday` has them. One view, as the letter alone was, its padding making it round: the month
 * has few to spare, and a fixed size or an image would take more. Square before Android 12, where
 * `cornerRadius` does nothing. */
@Composable
internal fun HolidayMark(context: Context, holiday: String, picked: Boolean, faint: Boolean, scale: Float) {
    val off = holiday == "off"
    val (ground, letter) = LocalColors.current.holiday(off, picked, faint)
    // The padding grows with the letter as the system's font size has it, and the circle stays round.
    val em = em(LocalContext.current, HOLIDAY_MARK * scale)
    Text(
        context.getString(if (off) R.string.day_off_mark else R.string.workday_mark),
        GlanceModifier.background(ground).cornerRadius(em).padding(horizontal = em * 5 / 16, vertical = em / 16),
        style = TextStyle(color = letter, fontSize = HOLIDAY_MARK.sp * scale, fontWeight = FontWeight.Bold, fontFamily = LocalColors.current.font),
    )
}

/** How large the letter of 休 and 班 is: the circle is 13/8 of it wide. */
internal const val HOLIDAY_MARK = 8f

/** How large `sp` large text is in dp, as the system's font size has it. */
internal fun em(context: Context, sp: Float): Dp = context.resources.displayMetrics.let { (TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sp, it) / it.density).dp }

/** What a row says of a task on `day`: when it is due, and that it is a later time; `narrow`, under its title, which has the
 * line to itself; and under that its folder, unless `compact`. */
private class DaySaid(context: Context, val entry: Entry, day: LocalDate, now: LocalDateTime, countdown: Boolean, val compact: Boolean, val narrow: Boolean) {
    // Overdue from a day before the one it is listed on, it says which; a later time is on its day.
    val time = if (!entry.later && entry.due.date.isBefore(day)) entry.due.label(context, now, countdown).upperFirst() else entry.due.timeLabel(context, now)
    val later = context.getString(R.string.a_later_time).takeIf { entry.later }

    // A later time is due when the one now is done: it is late only by that one, which is not its own.
    val late = !entry.later && entry.due.overdue(now)
    val badges = if (narrow) emptyList() else entry.badges
    val folder = entry.folder.takeIf { !compact && it != "/" }?.let(::folderName)

    /** What is not the title's of its line but for its badges. */
    fun beside(context: Context, scale: Float, colors: Colors): Dp {
        val start = EDGE * 2 + CIRCLE
        return if (narrow) start else start + taken(context, later, 6.dp, scale, colors.face()) + taken(context, time, 8.dp, scale, colors.face())
    }

    @Composable
    fun row(context: Context, first: Boolean, scale: Float): ListRow {
        val colors = LocalColors.current
        val beside = beside(context, scale, colors)
        val under = narrow && (time != null || later != null)
        val row = taskRow(context, entry.title, beside + badgesWide(context, badges, beside, scale), folder != null || under, entrySpace(compact) * scale, true, first, scale, colors.face())
        return if (folder != null && under) ListRow(row.high + textLine(context, 12f * scale, colors.face()), row.title, row.beside) else row
    }
}

/** A task on the day picked, as the agenda's, with a circle: one to do ticks it off, as in the “接下来”
 * widget, `ticked` showing it done meanwhile, unless only to view; one waiting, or a later time, can't be,
 * and is open to see why, as the app's are. The rest of it, the line above it too, opens the task. Its title is on up to
 * `lines`. */
@Composable
private fun DayEntry(context: Context, said: DaySaid, lines: Int, first: Boolean, ticked: Boolean, scale: Float) {
    val entry = said.entry
    val colors = LocalColors.current.let { if (entry.mine) it else it.theirs }
    Box(GlanceModifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
        Column(GlanceModifier.fillMaxWidth().padding(horizontal = EDGE).clickable(open(context, "nexttodo://task/${entry.id}"))) {
            if (!first) Divider()
            val title = TextStyle(
                color = if (ticked) colors.done else colors.text,
                fontSize = TITLE_SIZE.sp * scale,
                textDecoration = if (ticked) TextDecoration.LineThrough else null,
                fontFamily = colors.font,
            )
            val faint = TextStyle(color = colors.secondary, fontSize = 12.sp * scale, fontFamily = colors.font)
            val timeStyle = TextStyle(color = if (said.late) colors.overdue else colors.secondary, fontSize = 12.sp * scale, fontFamily = colors.font)
            val space = entrySpace(said.compact) * scale
            Column(GlanceModifier.fillMaxWidth().padding(start = CIRCLE, top = space, bottom = space)) {
                Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(entry.title, GlanceModifier.defaultWeight(), style = title, maxLines = lines)
                    if (!said.narrow) {
                        if (said.badges.isNotEmpty()) TitleBadges(said.badges, said.beside(context, scale, colors), scale)
                        said.later?.let { Text(it, GlanceModifier.padding(start = 6.dp), style = faint, maxLines = 1) }
                        said.time?.let { Text(it, GlanceModifier.padding(start = 8.dp), style = timeStyle, maxLines = 1) }
                    }
                }
                if (said.narrow && (said.later != null || said.time != null)) {
                    Row(GlanceModifier.fillMaxWidth()) {
                        said.time?.let { Text(it, GlanceModifier.padding(end = 6.dp), style = timeStyle, maxLines = 1) }
                        said.later?.let { Text(it, style = faint, maxLines = 1) }
                    }
                }
                said.folder?.let { Text(it, style = faint, maxLines = 1) }
            }
        }
        val todo = entry.ready && !entry.later
        if (todo && entry.editable) {
            CompositionLocalProvider(LocalColors provides colors) { Tick(context, entry.id, entry.title, entry.folder, entry.occurrence, ticked) }
        } else {
            // Not to be tapped: a tap here opens the task, as on the rest of the line.
            val (circle, tint) = if (todo) R.drawable.ic_widget_check to colors.mark(entry.folder).first else R.drawable.ic_widget_dashed to colors.rail
            Box(GlanceModifier.width(EDGE + CIRCLE).height(CIRCLE).padding(start = EDGE), contentAlignment = Alignment.CenterStart) {
                Image(ImageProvider(circle), null, GlanceModifier.size(26.dp).padding(2.dp), colorFilter = ColorFilter.tint(tint))
            }
        }
    }
}

class PickDayAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        updateAppWidgetState(context, glanceId) {
            it[PICKED] = parameters[DayKey]!!
            it[TURNED_ON] = LocalDate.now().toString()
        }
        WeekWidget().update(context, glanceId)
    }
}

class WeekWidgetReceiver : WidgetReceiver() {
    override val glanceAppWidget = WeekWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        Widget.schedule(context)
        Agenda.placedChanged(context)
        // The list now, which has when the next task starts, for the alarm: there may have been none.
        Widget.started(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        Widget.unschedule(context)
        Agenda.placedChanged(context)
    }
}
