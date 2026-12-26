package cn.juniexd.nexttodo.widget

import android.appwidget.AppWidgetManager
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


/** The most tasks a widget lists, the rest only counted: the launcher is handed all of them at once, and too much at once
 * stops its updates of every widget (docs/android/widgets.md#接下来). */
internal const val MOST_LISTED = 40
/** How many times a widget has been resized (`WidgetReceiver`): those being drawn read their size again, which Glance
 * does not for one of one size. */
internal val resizings = MutableStateFlow(0)

/** Draws `content` with `LocalSize` the size the widget `id` has on the home screen, held upright: its least width and
 * largest height; before the launcher has given any, the least it may be. For a widget drawn once (`SizeMode.Single`),
 * whatever sizes the launcher names. `SizeMode.Exact` draws one for each, all handed over together, and too much at once
 * stops the launcher's updates of every widget (docs/android/widgets.md#接下来). */
@Composable
internal fun AtItsSize(id: Int, content: @Composable () -> Unit) {
    val context = LocalContext.current
    val resizing by resizings.collectAsState()
    val options = remember(resizing) { AppWidgetManager.getInstance(context).getAppWidgetOptions(id) }
    val given = { key: String -> options.getInt(key).takeIf { it > 0 }?.dp }
    val least = LocalSize.current
    val size = DpSize(given(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH) ?: least.width, given(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT) ?: least.height)
    CompositionLocalProvider(LocalSize provides size, content)
}
