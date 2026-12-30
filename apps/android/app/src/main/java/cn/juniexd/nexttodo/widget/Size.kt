package cn.juniexd.nexttodo.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import cn.juniexd.nexttodo.RunLog
import kotlin.math.absoluteValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Whether the phone folds: its launcher has a home screen for each of its screens, and names a widget's sizes on all of them.
 * Known as the app starts. */
internal var folds = false

/** The size the widget `id` has on the home screen held upright and on its side: what the launcher tells, unless a tap told
 * better (`sizeTapped`); none before the launcher has told any. */
internal fun sizesHeld(context: Context, id: Int): Pair<DpSize, DpSize>? {
    val seen = Widget.of(context, id)
    val real = { told: DpSize -> seen.getString(seenAs(told), null)?.split('x')?.map { it.toFloat().dp }?.let { (width, height) -> DpSize(width, height) } ?: told }
    return sizesTold(context, id)?.let { (upright, aside) -> real(upright) to real(aside) }
}

/** What the size of a widget told to be `told` is kept under, of its own. */
private fun seenAs(told: DpSize) = "seen-${told.width.value.toInt()}x${told.height.value.toInt()}"

private const val ASIDE = "aside"

/** Has a tap on all of the card `id`, by this, tell how large it is (`sizeTapped`), drawn for the phone on its side or not. */
internal fun Intent.tellingSize(id: Int, aside: Boolean) = putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id).putExtra(ASIDE, aside)

/** Some launchers tell a widget's size with the name they write under it, and draw it lower than they say. A tap on a card, by
 * `intent`, comes with where it is: should its size differ, that is kept, and the card is drawn again. Not on a phone that
 * folds, whose launcher names the sizes on both its screens. */
internal fun sizeTapped(context: Context, intent: Intent) {
    val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    val at = intent.sourceBounds
    if (folds || id == AppWidgetManager.INVALID_APPWIDGET_ID || at == null) return
    val told = sizesTold(context, id)?.let { if (intent.getBooleanExtra(ASIDE, false)) it.second else it.first } ?: return
    val density = context.resources.displayMetrics.density
    val real = DpSize((at.width() / density).dp, (at.height() / density).dp)
    // Told in whole dp, and laid out in whole pixels.
    val same = maxOf((real.width - told.width).value.absoluteValue, (real.height - told.height).value.absoluteValue) < 3
    val now = if (same) null else "${real.width.value}x${real.height.value}"
    val seen = Widget.of(context, id)
    if (seen.getString(seenAs(told), null) == now) return
    seen.edit().putString(seenAs(told), now).apply()
    RunLog.say("a card the launcher tells to be $told is $real")
    resizings.update { it + 1 }
    CoroutineScope(Dispatchers.Default).launch { redraw(context, Kind.CARD) }
}

/** What the launcher tells: upright the least width and largest height, on its side the largest width and least height; of a
 * width or a height it gives one of, that. */
private fun sizesTold(context: Context, id: Int): Pair<DpSize, DpSize>? {
    val options = AppWidgetManager.getInstance(context).getAppWidgetOptions(id)
    val of = { key: String, or: String -> (options.getInt(key).takeIf { it > 0 } ?: options.getInt(or)).dp }
    val upright = DpSize(
        of(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH),
        of(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT),
    )
    if (upright.width <= 0.dp || upright.height <= 0.dp) return null
    return upright to DpSize(
        of(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH),
        of(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT),
    )
}

/** The most tasks a widget lists, the rest only counted: the launcher is handed all of them at once, and too much at once
 * stops its updates of every widget (docs/android/widgets.md#接下来). */
internal const val MOST_LISTED = 40

/** How many times a widget has been resized (`WidgetReceiver`): those being drawn read their size again, which Glance
 * does not for one of one size. */
internal val resizings = MutableStateFlow(0)

/** Draws `content` with `LocalSize` the size the widget `id` has on the home screen, held upright; before the launcher has given
 * any, the least it may be. For a widget drawn once (`SizeMode.Single`),
 * whatever sizes the launcher names. `SizeMode.Exact` draws one for each, all handed over together, and too much at once
 * stops the launcher's updates of every widget (docs/android/widgets.md#接下来). */
@Composable
internal fun AtItsSize(id: Int, content: @Composable () -> Unit) {
    val context = LocalContext.current
    val resizing by resizings.collectAsState()
    val held = remember(resizing) { sizesHeld(context, id) }
    CompositionLocalProvider(LocalSize provides (held?.first ?: LocalSize.current), content)
}
