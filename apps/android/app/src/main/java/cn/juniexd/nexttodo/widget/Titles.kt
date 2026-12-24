package cn.juniexd.nexttodo.widget

import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import android.text.TextPaint
import android.util.TypedValue
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.glance.LocalContext
import androidx.glance.LocalSize

/** How large a task's title is drawn. */
internal const val TITLE_SIZE = 15f

/** A row of a widget's list as it is laid out: `high` with its title on one line, which has the widget's width but for
 * `beside`; none, of a day's name say. */
internal class ListRow(val high: Dp, val title: String? = null, val beside: Dp = 0.dp)

/** How many lines the title of each of `rows` gets (docs/android/widgets.md#接下来): a second for those that don't fit on
 * one, from the first on, as long as the widget still holds all the rows, `room` high under its header; else one, cut off. */
@Composable
internal fun titleLines(rows: List<ListRow>, room: Dp, scale: Float): List<Int> {
    val context = LocalContext.current
    val face = LocalColors.current.face()
    val width = LocalSize.current.width
    val line = textLine(context, TITLE_SIZE * scale, face)
    var left = rows.fold(room) { left, row -> left - row.high }
    return rows.map { row ->
        if (row.title == null || left < line || wide(context, row.title, TITLE_SIZE * scale, face) <= width - row.beside) return@map 1
        left -= line
        2
    }
}

/** A task's row, `space` over and under what it says: its title, and `under` it another line; as high as its `circle`
 * at least, should it have one; a line over it unless it is the `first`. */
internal fun taskRow(context: Context, title: String, beside: Dp, under: Boolean, space: Dp, circle: Boolean, first: Boolean, scale: Float, face: Typeface): ListRow {
    val said = textLine(context, TITLE_SIZE * scale, face) + (if (under) textLine(context, 12f * scale, face) else 0.dp) + space * 2 + (if (first) 0.dp else 1.dp)
    return ListRow(if (circle) maxOf(said, CIRCLE) else said, title, beside)
}

/** How wide `text` is on a line, `sp` large in `face`, in whole pixels as a `TextView` makes itself. */
internal fun wide(context: Context, text: String, sp: Float, face: Typeface): Dp {
    val metrics = context.resources.displayMetrics
    return (kotlin.math.ceil(paint(context, sp, face).measureText(text)) / metrics.density).dp
}

/** How high a line of `sp` large text in `face` is, with the system's font size: as a `TextView` with its font
 * padding has it. */
internal fun textLine(context: Context, sp: Float, face: Typeface): Dp =
    (paint(context, sp, face).fontMetricsInt.let { it.bottom - it.top } / context.resources.displayMetrics.density).dp

private fun paint(context: Context, sp: Float, face: Typeface) = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
    textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sp, context.resources.displayMetrics)
    typeface = face
}
