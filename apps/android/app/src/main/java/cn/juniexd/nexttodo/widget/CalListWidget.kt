package cn.juniexd.nexttodo.widget

import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.intPreferencesKey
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
import androidx.glance.appwidget.lazy.itemsIndexed
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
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

/** The 4×2 "calendar + list" widget: a to-do list on the left, a month calendar on the right, picking a
 * day on the calendar shows that day's tasks. A blend of the “一周” and “月历” widgets, laid out like the
 * home-screen calendar widget the look is modelled on. */
class CalListWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact

    override val previewSizeMode = previewAt(300.dp, 180.dp)

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val widget = GlanceAppWidgetManager(context).getAppWidgetId(id)
        val changes = Agenda.weekChanges(context, widget)
        val first = Widget.firstShown { Agenda.week(context, widget) }
        provideContent {
            val week by changes.collectAsState(first)
            val picked = currentState(CAL_PICKED)?.let(LocalDate::parse)
            val turned = currentState(CAL_TURNED_ON) == week.now.toLocalDate().toString()
            val by = if (turned) currentState(CAL_TURNED_BY) ?: 0 else 0
            CompositionLocalProvider(LocalColors provides Colors(week.look, week.palettes)) {
                CalListContent(week.speaking, week, picked, by)
            }
        }
    }

    override suspend fun providePreview(context: Context, widgetCategory: Int) = provideContent {
        val week = Sample.week(context)
        CompositionLocalProvider(LocalColors provides Colors(week.look, week.palettes)) {
            CalListContent(week.speaking, week, null, 0)
        }
    }
}

/** The day picked on the calendar, and the month the arrows turned to, in this widget's own state. */
internal val CAL_PICKED = stringPreferencesKey("cal_picked")
private val CAL_TURNED_ON = stringPreferencesKey("cal_turned_on")
private val CAL_TURNED_BY = intPreferencesKey("cal_turned_by")
private val CAL_MONTHS = -1..2

internal val CalDayKey = ActionParameters.Key<String>("cal_day")
private val CalByKey = ActionParameters.Key<Int>("cal_by")

/** How many tasks the list shows, so the calendar and the list stay within the launcher's view budget. */
private const val CAL_MOST = 8

/** The width of the calendar half: seven columns. */
private val CAL_WEEK_WIDTH = 112.dp

@Composable
private fun CalListContent(context: Context, week: Week, picked: LocalDate?, by: Int) {
    val now = week.now
    val today = now.toLocalDate()
    val look = week.look
    val scale = look.scale
    val colors = LocalColors.current
    val first = today.withDayOfMonth(1).plusMonths(by.toLong())
    val calendar = open(context, "nexttodo://calendar/month/${if (by == 0) today else first}")
    val add = actionStartActivity(Intent(context, QuickAddActivity::class.java).putExtra(QuickAddActivity.ON, (picked ?: today).toString()))
    val refresh = actionRunCallback<AgendaRefreshAction>()

    Card {
        CalHeader(context, week, first, by, refresh, add)
        if (!week.signedIn) {
            Note(context.getString(R.string.open_to_sign_in), open(context, "nexttodo://home"))
            return@Card
        }
        // The picked day only while it is in the month on show; otherwise today, or the month's first.
        val day = picked?.takeIf { it.year == first.year && it.month == first.month } ?: if (by == 0) today else first
        Row(GlanceModifier.fillMaxWidth().defaultWeight()) {
            // Left: the list of the picked day's tasks.
            Column(GlanceModifier.defaultWeight().fillMaxHeight().padding(end = 4.dp)) {
                val overdue = if (day == today) week.overdue else emptyList()
                val entries = (overdue + week.due[day].orEmpty()).take(CAL_MOST)
                if (entries.isEmpty()) {
                    Text(
                        context.getString(R.string.nothing_due_on_day),
                        GlanceModifier.defaultWeight().fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp).clickable(calendar),
                        style = TextStyle(color = colors.secondary, fontSize = 12.sp * scale, fontFamily = colors.font),
                    )
                } else {
                    LazyColumn(GlanceModifier.fillMaxWidth()) {
                        itemsIndexed(entries) { i, entry -> CalEntry(context, entry, i == 0, week.ticked.any(entry::same), day, now, scale) }
                    }
                }
            }
            Box(GlanceModifier.width(1.dp).fillMaxHeight().background(colors.divider)) {}
            // Right: the month calendar.
            Column(GlanceModifier.width(CAL_WEEK_WIDTH).fillMaxHeight()) {
                CalMonth(context, week, first, day, today, scale)
            }
        }
    }
}

/** The header: `‹ month ›`, 今 back to today, and the refresh and add buttons the look has. */
@Composable
private fun CalHeader(context: Context, week: Week, first: LocalDate, by: Int, refresh: Action, add: Action) {
    val look = week.look
    val colors = LocalColors.current
    val scale = look.scale
    val calendar = open(context, "nexttodo://calendar/month/${if (by == 0) week.now.toLocalDate() else first}")
    val arrow = @Composable { label: String, step: Int, start: Boolean ->
        val turns = by + step in CAL_MONTHS
        Box(
            GlanceModifier.width(if (start) 26.dp else 24.dp).fillMaxHeight().clickable(if (turns) actionRunCallback<CalTurnMonthAction>(actionParametersOf(CalByKey to step)) else calendar),
            contentAlignment = Alignment.Center,
        ) {
            Text(label, style = TextStyle(color = if (turns) colors.text else colors.done, fontSize = 20.sp * scale, fontFamily = colors.font))
        }
    }
    Row(GlanceModifier.fillMaxWidth().height(38.dp * scale), verticalAlignment = Alignment.CenterVertically) {
        arrow("‹", -1, true)
        Box(GlanceModifier.clickable(calendar), contentAlignment = Alignment.CenterStart) {
            Text(context.formatDate("MMM", first), style = TextStyle(color = colors.text, fontSize = 16.sp * scale, fontWeight = FontWeight.Bold, fontFamily = colors.font), maxLines = 1)
        }
        arrow("›", 1, false)
        Box(GlanceModifier.width(30.dp).fillMaxHeight().clickable(actionRunCallback<CalThisMonthAction>()), contentAlignment = Alignment.Center) {
            Text(context.getString(R.string.today), style = TextStyle(color = colors.primary, fontSize = 12.sp * scale, fontWeight = colors.medium, fontFamily = colors.font), maxLines = 1)
        }
        Spacer(GlanceModifier.defaultWeight())
        Buttons(context, look, refresh, add, 2.dp, 2.dp)
    }
}

/** A task on the picked day: a circle to complete it, the title, and its time on the right. The time is
 * written in the widget's own text colour, as asked. */
@Composable
private fun CalEntry(context: Context, entry: Entry, first: Boolean, ticked: Boolean, day: LocalDate, now: LocalDateTime, scale: Float) {
    val colors = LocalColors.current.let { if (entry.mine) it else it.theirs }
    Box(GlanceModifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
        Column(GlanceModifier.fillMaxWidth().padding(end = 4.dp).clickable(open(context, "nexttodo://task/${entry.id}"))) {
            if (!first) Divider(CIRCLE)
            val title = TextStyle(
                color = if (ticked) colors.done else colors.text,
                fontSize = 13.sp * scale,
                textDecoration = if (ticked) TextDecoration.LineThrough else null,
                fontFamily = colors.font,
            )
            val time = entry.due.timeLabel(context, now)
            val timeStyle = TextStyle(color = colors.text, fontSize = 11.sp * scale, fontFamily = colors.font)
            Row(GlanceModifier.fillMaxWidth().padding(start = CIRCLE, top = 5.dp * scale, bottom = 5.dp * scale), verticalAlignment = Alignment.CenterVertically) {
                Text(entry.title, GlanceModifier.defaultWeight(), style = title, maxLines = 1)
                if (time != null) Text(time, GlanceModifier.padding(start = 4.dp), style = timeStyle, maxLines = 1)
            }
        }
        val todo = entry.ready && !entry.later
        if (todo && entry.editable) {
            CompositionLocalProvider(LocalColors provides colors) { Tick(context, entry.id, entry.title, entry.folder, entry.occurrence, ticked) }
        } else {
            val (circle, tint) = if (todo) R.drawable.ic_widget_check to colors.mark(entry.folder).first else R.drawable.ic_widget_dashed to colors.rail
            Box(GlanceModifier.width(EDGE + CIRCLE).height(CIRCLE).padding(start = EDGE), contentAlignment = Alignment.CenterStart) {
                Image(ImageProvider(circle), null, GlanceModifier.size(26.dp).padding(2.dp), colorFilter = ColorFilter.tint(tint))
            }
        }
    }
}

/** The month grid: weekday names, then the days with a dot for each day that has tasks. The weekday names
 * use the same colour as the day numbers, as asked, and the picked day is tinted like today. */
@Composable
private fun CalMonth(context: Context, week: Week, first: LocalDate, picked: LocalDate, today: LocalDate, scale: Float) {
    val colors = LocalColors.current
    val scaleWeekdays = context.weekdays()
    val order = if (week.weekStart == DayOfWeek.SUNDAY) listOf(scaleWeekdays.last()) + scaleWeekdays.dropLast(1) else scaleWeekdays
    Row(GlanceModifier.fillMaxWidth().height(16.dp)) {
        for (w in order) {
            Text(w, GlanceModifier.defaultWeight(), style = TextStyle(color = colors.text, fontSize = 10.sp * scale, textAlign = TextAlign.Center, fontFamily = colors.font), maxLines = 1)
        }
    }
    val into = intoWeek(first, week.weekStart)
    val start = first.minusDays(into)
    val weeks = (into.toInt() + first.lengthOfMonth() + 6) / 7
    Column(GlanceModifier.fillMaxWidth()) {
        for (wi in 0 until weeks) {
            Row(GlanceModifier.fillMaxWidth().height(19.dp)) {
                for (d in 0..6) {
                    val date = start.plusDays((7L * wi) + d)
                    val chosen = date == picked
                    val isToday = date == today
                    val inMonth = date.month == first.month
                    val hasDot = week.due[date].orEmpty().isNotEmpty()
                    Column(
                        GlanceModifier.defaultWeight().clickable(actionRunCallback<CalPickDayAction>(actionParametersOf(CalDayKey to date.toString()))),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Box(
                            GlanceModifier.size(16.dp).background(if (chosen || isToday) colors.primary else colors.none).padding(2.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                "${date.dayOfMonth}",
                                style = TextStyle(
                                    color = if (chosen || isToday) colors.onPrimary else if (inMonth) colors.text else colors.done,
                                    fontSize = 10.sp * scale,
                                    fontWeight = if (inMonth) FontWeight.Bold else colors.medium,
                                    fontFamily = colors.font,
                                ),
                                maxLines = 1,
                            )
                        }
                        if (hasDot) Image(ImageProvider(R.drawable.ic_widget_dot), null, GlanceModifier.size(3.dp).padding(top = 1.dp), colorFilter = ColorFilter.tint(colors.primary))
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
        updateAppWidgetState(context, glanceId) {
            val today = LocalDate.now().toString()
            val by = ((if (it[CAL_TURNED_ON] == today) it[CAL_TURNED_BY] ?: 0 else 0) + parameters[CalByKey]!!).coerceIn(CAL_MONTHS)
            if (by == 0) {
                it.remove(CAL_TURNED_ON)
                it.remove(CAL_TURNED_BY)
            } else {
                it[CAL_TURNED_ON] = today
                it[CAL_TURNED_BY] = by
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
            it.remove(CAL_TURNED_BY)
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
