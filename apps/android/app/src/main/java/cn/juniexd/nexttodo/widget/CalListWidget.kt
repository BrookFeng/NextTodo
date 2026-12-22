package cn.juniexd.nexttodo.widget

import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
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
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextDecoration
import androidx.glance.text.TextStyle
import cn.juniexd.nexttodo.QuickAddActivity
import cn.juniexd.nexttodo.R
import cn.juniexd.nexttodo.formatDate
import cn.juniexd.nexttodo.weekdays
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.flow.onEach

/** The 4×2 "calendar + list" widget: a to-do list on the left, a month calendar on the right, picking a
 * day on the calendar shows that day's tasks. A blend of the “一周” and “月历” widgets, laid out like the
 * home-screen calendar widget the look is modelled on. */
class CalListWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact

    override val previewSizeMode = previewAt(300.dp, 180.dp)

    /** The week last read for each widget. Picking a day only changes which of its tasks are shown, so
     * reusing what was read before avoids parsing every stored task again and halves the switch's delay;
     * the flow below refreshes it in the background. */
    companion object {
        private val lastWeeks = ConcurrentHashMap<Int, Week>()
    }

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val widget = GlanceAppWidgetManager(context).getAppWidgetId(id)
        val changes = Agenda.weekChanges(context, widget).onEach { lastWeeks[widget] = it }
        val first = lastWeeks[widget] ?: Widget.firstShown { Agenda.week(context, widget) }.also { lastWeeks[widget] = it }
        provideContent {
            val week by changes.collectAsState(first)
            val picked = currentState(CAL_PICKED)?.let(LocalDate::parse)
            val today = week.now.toLocalDate()
            val turned = currentState(CAL_TURNED_ON) == today.toString()
            // Store the absolute month shown, not a bounded offset, so the arrows never hit a limit.
            val shown = if (turned) currentState(CAL_TURNED_MONTH)?.let(LocalDate::parse) ?: today.withDayOfMonth(1) else today.withDayOfMonth(1)
            CompositionLocalProvider(LocalColors provides Colors(week.look, week.palettes)) {
                CalListContent(week.speaking, week, picked, shown)
            }
        }
    }

    override suspend fun providePreview(context: Context, widgetCategory: Int) = provideContent {
        val week = Sample.week(context)
        CompositionLocalProvider(LocalColors provides Colors(week.look, week.palettes)) {
            CalListContent(week.speaking, week, null, week.now.toLocalDate().withDayOfMonth(1))
        }
    }
}

/** The day picked on the calendar, and the month the arrows turned to, in this widget's own state. */
internal val CAL_PICKED = stringPreferencesKey("cal_picked")
private val CAL_TURNED_ON = stringPreferencesKey("cal_turned_on")
/** The absolute first day of the month on show, e.g. 2028-01-01. No range, so turning is unbounded. */
private val CAL_TURNED_MONTH = stringPreferencesKey("cal_turned_month")

internal val CalDayKey = ActionParameters.Key<String>("cal_day")
private val CalMonthKey = ActionParameters.Key<String>("cal_month")

/** How many tasks the list shows; any more are counted on a row under them. Kept small so the calendar
 * and the list stay within the launcher's view budget. */
private const val CAL_MOST = 8

/** Sizes, in dp, of the mark under a day with tasks and the corner marks for 补班/休假. */
private const val CAL_DOT_DP = 4
private const val CAL_HOLIDAY_DP = 5

@Composable
private fun CalListContent(context: Context, week: Week, picked: LocalDate?, first: LocalDate) {
    val now = week.now
    val today = now.toLocalDate()
    val look = week.look
    val scale = look.scale
    val colors = LocalColors.current
    val atThisMonth = first.year == today.year && first.month == today.month
    val calendar = open(context, "nexttodo://calendar/month/${if (atThisMonth) today else first}")
    // The days the agenda data covers (`Agenda.span`). Turning past them shows no data, not "no tasks".
    val (spanFrom, spanDays) = Agenda.span(today, week.weekStart)
    val spanTo = spanFrom.plusDays(spanDays - 1L)
    val add = actionStartActivity(Intent(context, QuickAddActivity::class.java).putExtra(QuickAddActivity.ON, (picked ?: today).toString()))

    Card {
        CalHeader(context, week, first, add)
        if (!week.signedIn) {
            Note(context.getString(R.string.open_to_sign_in), open(context, "nexttodo://home"))
            return@Card
        }
        // The picked day only while it is in the month on show; otherwise today, or the month's first.
        val day = picked?.takeIf { it.year == first.year && it.month == first.month } ?: if (atThisMonth) today else first
        Row(GlanceModifier.fillMaxWidth().defaultWeight()) {
            // Left: the list of the picked day's tasks. Both halves share the width equally.
            // Shifted up and right so the last row's circle clears the card's rounded bottom.
            Column(GlanceModifier.defaultWeight().fillMaxHeight().padding(start = 3.8f.dp, end = 4.dp, top = (-4.5f).dp)) {
                val overdue = if (day == today) week.overdue else emptyList()
                val all = overdue + week.due[day].orEmpty()
                val entries = all.take(CAL_MOST)
                val inSpan = !day.isBefore(spanFrom) && !day.isAfter(spanTo)
                if (!inSpan) {
                    // Outside what the data holds: say so, rather than that nothing is due.
                    Text(
                        context.getString(R.string.no_data_on_day),
                        GlanceModifier.defaultWeight().fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp).clickable(calendar),
                        style = TextStyle(color = colors.secondary, fontSize = 12.sp * scale, fontFamily = colors.font),
                    )
                } else if (entries.isEmpty()) {
                    Text(
                        context.getString(R.string.nothing_due_on_day),
                        GlanceModifier.defaultWeight().fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp).clickable(calendar),
                        style = TextStyle(color = colors.secondary, fontSize = 12.sp * scale, fontFamily = colors.font),
                    )
                } else {
                    LazyColumn(GlanceModifier.fillMaxWidth()) {
                        items(entries) { entry -> CalEntry(context, entry, week.ticked.any(entry::same), day, now, scale) }
                        // The rest are only counted, as the other widgets do.
                        if (all.size > entries.size) item { CalMore(context, all.size - entries.size, day, scale) }
                    }
                }
            }
            // Right: the month calendar, the same width as the list. No divider between the halves.
            // Shifted up 1.3dp and left 1.3dp relative to the list.
            Column(GlanceModifier.defaultWeight().fillMaxHeight().padding(start = 2.7f.dp, top = (-1.3f).dp)) {
                CalMonth(context, week, first, day, today, scale)
            }
        }
    }
}

/** The header: `‹ month ›` and 今 back to today, plus the add button the look has. The arrows
 * are filled triangles drawn as images, at a fixed size independent of the device's font, aligned to the
 * month text by vertical centring. */
@Composable
private fun CalHeader(context: Context, week: Week, first: LocalDate, add: Action) {
    val look = week.look
    val colors = LocalColors.current
    val scale = look.scale
    val calendar = open(context, "nexttodo://calendar/month/${first}")
    // Fixed height so a third-party font on the device cannot change the arrows' size.
    val arrowBox = 20.dp
    val arrowIcon = 13.dp
    val arrow = @Composable { icon: Int, step: Int ->
        // Pass the absolute target month; no range limit, so turning never stops at a boundary.
        val target = first.plusMonths(step.toLong()).withDayOfMonth(1).toString()
        Box(
            GlanceModifier.size(arrowBox).clickable(actionRunCallback<CalTurnMonthAction>(actionParametersOf(CalMonthKey to target))),
            contentAlignment = Alignment.Center,
        ) {
            Image(
                ImageProvider(icon),
                null,
                modifier = GlanceModifier.size(arrowIcon),
                colorFilter = ColorFilter.tint(colors.text),
            )
        }
    }
    Row(GlanceModifier.fillMaxWidth().height(38.dp * scale), verticalAlignment = Alignment.CenterVertically) {
        arrow(R.drawable.ic_widget_chevron_left, -1)
        Box(GlanceModifier.padding(horizontal = 8.dp).clickable(calendar), contentAlignment = Alignment.CenterStart) {
            Text(context.formatDate("MMM", first), style = TextStyle(color = colors.text, fontSize = 16.sp * scale, fontWeight = FontWeight.Bold, fontFamily = colors.font), maxLines = 1)
        }
        arrow(R.drawable.ic_widget_chevron_right, 1)
        // The empty stretch between the month and the buttons opens the app, as asked.
        Box(GlanceModifier.defaultWeight().fillMaxHeight().clickable(open(context, "nexttodo://home"))) {}
        // Buttons, right-aligned to the calendar's last ("日") column and shifted 2dp right. Refresh was
        // removed: 今 now sits where refresh was, and add follows it with the same zero gap.
        Row(GlanceModifier.padding(end = (-2f).dp), verticalAlignment = Alignment.CenterVertically) {
            // "今": same 32dp box as the old refresh, a size smaller (16sp), in the widget's own text
            // colour, with the same square press background as the date cells.
            Box(
                GlanceModifier.size(32.dp).clickable(actionRunCallback<CalThisMonthAction>(), R.drawable.widget_ripple_square),
                contentAlignment = Alignment.Center,
            ) {
                Text("今", style = TextStyle(color = colors.text, fontSize = 16.sp * scale, fontWeight = colors.medium, fontFamily = colors.font), maxLines = 1)
            }
            if (look.add) {
                Box(GlanceModifier.size(32.dp).clickable(add, R.drawable.widget_ripple_square), contentAlignment = Alignment.Center) {
                    Image(
                        ImageProvider(R.drawable.ic_add),
                        context.getString(R.string.add_task),
                        modifier = GlanceModifier.size(22.dp),
                        colorFilter = ColorFilter.tint(colors.icon),
                    )
                }
            }
        }
    }
}

/** A task on the picked day: a small circle to complete it, the title, and its time on the right. The
 * circle is the height of the title text, with one space after it; no lines between rows, as asked.
 * The time is written in the widget's own text colour. */
@Composable
private fun CalEntry(context: Context, entry: Entry, ticked: Boolean, day: LocalDate, now: LocalDateTime, scale: Float) {
    val colors = LocalColors.current.let { if (entry.mine) it else it.theirs }
    // Circle as tall as the 13sp title (~15dp); one space of gap after it.
    val circle = 15.dp
    val gap = 7.dp
    val indent = circle + gap
    val rowPad = 3.dp * scale // 60% of the stock 5.dp
    Box(GlanceModifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
        Column(GlanceModifier.fillMaxWidth().padding(end = 4.dp).clickable(open(context, "nexttodo://task/${entry.id}"))) {
            val title = TextStyle(
                color = if (ticked) colors.done else colors.text,
                fontSize = 13.sp * scale,
                textDecoration = if (ticked) TextDecoration.LineThrough else null,
                fontFamily = colors.font,
            )
            val time = entry.due.timeLabel(context, now)
            val timeStyle = TextStyle(color = colors.text, fontSize = 11.sp * scale, fontFamily = colors.font)
            Row(GlanceModifier.fillMaxWidth().padding(start = indent, top = rowPad, bottom = rowPad), verticalAlignment = Alignment.CenterVertically) {
                Text(entry.title, GlanceModifier.defaultWeight(), style = title, maxLines = 1)
                if (time != null) Text(time, GlanceModifier.padding(start = 4.dp), style = timeStyle, maxLines = 1)
            }
        }
        val todo = entry.ready && !entry.later
        val (circleIcon, circleTint) = when {
            ticked -> R.drawable.ic_widget_dot to colors.mark(entry.folder).first
            todo -> R.drawable.ic_widget_check to colors.mark(entry.folder).first
            else -> R.drawable.ic_widget_dashed to colors.rail
        }
        val completeParams = listOfNotNull(
            TaskKey to entry.id,
            TitleKey to entry.title,
            entry.occurrence?.let { OccurrenceKey to it.json().toString() },
        )
        val circleAction = if (todo && entry.editable) actionRunCallback<CompleteAction>(actionParametersOf(*completeParams.toTypedArray())) else open(context, "nexttodo://task/${entry.id}")
        Box(GlanceModifier.size(circle).clickable(circleAction, R.drawable.widget_ripple_circle), contentAlignment = Alignment.Center) {
            Image(
                ImageProvider(circleIcon),
                if (ticked) context.getString(R.string.done) else context.getString(R.string.mark_done),
                modifier = GlanceModifier.size(circle),
                colorFilter = ColorFilter.tint(circleTint),
            )
            if (ticked) {
                Image(ImageProvider(R.drawable.ic_widget_tick), null, modifier = GlanceModifier.size(circle).padding(3.dp), colorFilter = ColorFilter.tint(colors.mark(entry.folder).second))
            }
        }
    }
}

/** How many tasks the day has beyond the list, aligned with the titles; it opens that day in the app. */
@Composable
private fun CalMore(context: Context, more: Int, day: LocalDate, scale: Float) {
    val colors = LocalColors.current
    Text(
        context.resources.getQuantityString(R.plurals.more, more, more),
        GlanceModifier.fillMaxWidth().padding(start = 22.dp, end = 4.dp, top = 2.dp * scale, bottom = 3.dp * scale)
            .clickable(open(context, "nexttodo://calendar/month/$day")),
        style = TextStyle(color = colors.secondary, fontSize = 11.sp * scale, fontFamily = colors.font),
        maxLines = 1,
    )
}

/** The month grid: weekday names, then the days with a dot for each day that has tasks and a corner mark
 * for 补班 (filled triangle) and 休假 (filled square). Rows share the height so the grid lines up with
 * the list beside it. Weekday names and numbers use the same colour, the picked day is tinted like today. */
@Composable
private fun CalMonth(context: Context, week: Week, first: LocalDate, picked: LocalDate, today: LocalDate, scale: Float) {
    val colors = LocalColors.current
    val scaleWeekdays = context.weekdays()
    val order = if (week.weekStart == DayOfWeek.SUNDAY) listOf(scaleWeekdays.last()) + scaleWeekdays.dropLast(1) else scaleWeekdays
    Column(GlanceModifier.fillMaxWidth().fillMaxHeight()) {
        Row(GlanceModifier.fillMaxWidth().height(20.dp)) {
            for (w in order) {
                Text(w, GlanceModifier.defaultWeight(), style = TextStyle(color = colors.text, fontSize = 11.sp * scale, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, fontFamily = colors.font), maxLines = 1)
            }
        }
        val into = intoWeek(first, week.weekStart)
        val start = first.minusDays(into)
        val weeks = (into.toInt() + first.lengthOfMonth() + 6) / 7
        Column(GlanceModifier.fillMaxWidth().defaultWeight()) {
            for (wi in 0 until weeks) {
                Row(GlanceModifier.fillMaxWidth().defaultWeight()) {
                    for (d in 0..6) {
                        val date = start.plusDays((7L * wi) + d)
                        val chosen = date == picked
                        val isToday = date == today
                        val inMonth = date.month == first.month
                        val hasDot = week.due[date].orEmpty().isNotEmpty()
                        val holiday = week.labels[date]?.holiday
                        Column(
                            GlanceModifier.defaultWeight(),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            // The day's own square carries the click, so the press background is a square
                            // (not the whole cell that also holds the dot).
                            Box(
                                GlanceModifier.size(18.dp)
                                    .background(if (chosen || isToday) colors.primary else colors.none)
                                    .clickable(
                                        actionRunCallback<CalPickDayAction>(actionParametersOf(CalDayKey to date.toString())),
                                        R.drawable.widget_ripple_square,
                                    ),
                                contentAlignment = Alignment.Center,
                            ) {
                                // Hide day numbers outside the current month, keeping the cell for the grid.
                                if (inMonth) {
                                    Text(
                                        "${date.dayOfMonth}",
                                        style = TextStyle(
                                            color = if (chosen || isToday) colors.onPrimary else colors.text,
                                            fontSize = 11.sp * scale,
                                            fontWeight = FontWeight.Bold,
                                            fontFamily = colors.font,
                                        ),
                                        maxLines = 1,
                                    )
                                }
                                // 补班/休假 corner mark: top-right of the square, the day's own text colour.
                                if (inMonth && holiday != null) {
                                    val mark = if (holiday == "work") R.drawable.ic_widget_triangle else R.drawable.ic_widget_square
                                    Box(GlanceModifier.fillMaxSize(), contentAlignment = Alignment.TopEnd) {
                                        Image(
                                            ImageProvider(mark),
                                            context.getString(if (holiday == "work") R.string.workday_mark else R.string.day_off_mark),
                                            modifier = GlanceModifier.size(CAL_HOLIDAY_DP.dp),
                                            colorFilter = ColorFilter.tint(if (chosen || isToday) colors.onPrimary else colors.text),
                                        )
                                    }
                                }
                            }
                            if (inMonth && hasDot) Image(ImageProvider(R.drawable.ic_widget_dot), null, modifier = GlanceModifier.size(CAL_DOT_DP.dp).padding(top = 1.dp), colorFilter = ColorFilter.tint(colors.primary))
                        }
                    }
                }
            }
        }
    }
}

class CalPickDayAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        updateAppWidgetState(context, glanceId) { it[CAL_PICKED] = parameters[CalDayKey]!! }
        CalListWidget().update(context, glanceId)
    }
}

class CalTurnMonthAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val target = parameters[CalMonthKey]!!
        updateAppWidgetState(context, glanceId) {
            val today = LocalDate.now().toString()
            val thisMonth = LocalDate.parse(target).withDayOfMonth(1) == LocalDate.now().withDayOfMonth(1)
            if (thisMonth) {
                it.remove(CAL_TURNED_ON)
                it.remove(CAL_TURNED_MONTH)
            } else {
                it[CAL_TURNED_ON] = today
                it[CAL_TURNED_MONTH] = target
            }
        }
        CalListWidget().update(context, glanceId)
    }
}

/** Back to this month and today, whenever it was turned to. */
class CalThisMonthAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        updateAppWidgetState(context, glanceId) {
            it.remove(CAL_TURNED_ON)
            it.remove(CAL_TURNED_MONTH)
            it.remove(CAL_PICKED)
        }
        CalListWidget().update(context, glanceId)
    }
}

class CalListWidgetReceiver : WidgetReceiver() {
    override val glanceAppWidget = CalListWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        Widget.schedule(context)
        Agenda.placedChanged(context)
        Widget.started(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        Widget.unschedule(context)
        Agenda.placedChanged(context)
    }
}
