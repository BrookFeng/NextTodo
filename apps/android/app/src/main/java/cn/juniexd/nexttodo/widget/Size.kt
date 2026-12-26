package cn.juniexd.nexttodo.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import kotlinx.coroutines.flow.MutableStateFlow

/** Whether the phone folds: its launcher has a home screen for each of its screens, and names a widget's sizes on all of them.
 * Known as the app starts. */
internal var folds = false

/** The size the widget `id` has on the home screen held upright, its least width and largest height, and on its side, its largest
 * width and least height: of a width or a height the launcher gives one of, that; none before it has given any. */
internal fun sizesHeld(context: Context, id: Int): Pair<DpSize, DpSize>? {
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
