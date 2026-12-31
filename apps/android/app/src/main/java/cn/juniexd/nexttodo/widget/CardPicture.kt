package cn.juniexd.nexttodo.widget

import android.annotation.SuppressLint
import android.appwidget.AppWidgetManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color as Paint
import android.graphics.Path
import android.os.SystemClock
import android.util.DisplayMetrics
import android.util.SizeF
import android.view.View
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.core.os.BundleCompat
import cn.juniexd.nexttodo.R
import cn.juniexd.nexttodo.RunLog
import java.lang.ref.WeakReference
import kotlin.coroutines.resume
import kotlin.math.roundToInt
import kotlin.math.sqrt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject

/** A card as its plugin draws it, by day and by night, one picture where the look has them alike. */
class CardPicture(val day: Drawn, val night: Drawn)

/** One of its pictures, and the buttons on it. */
class Drawn(val bitmap: Bitmap, val buttons: List<CardButton>)

/** A button on a card: what tapping it `does`, what it is read out as, whether its ends are round, and where it is, in dp from
 * the card's top left. */
class CardButton(val does: Does, val label: String, val round: Boolean, val left: Float, val top: Float, val right: Float, val bottom: Float) {
    sealed interface Does

    /** What is done where it is tapped, by the page (`CardCalls`). */
    sealed interface Tapped : Does

    /** Tells its plugin's background, which knows it as `action`. */
    data class Act(val action: String) : Tapped

    /** Marks a task done, at its time due on `due`, should it repeat. */
    data class Done(val task: String, val due: String?) : Tapped

    /** Opens its plugin's page `page`, on `item` of it, if any. */
    data class Open(val page: String, val item: String?) : Does

    /** Opens the window of its plugin's shortcut `id`, on `item`, if any. */
    data class Shortcut(val id: String, val item: String?) : Does

    /** Opens task `id`. */
    data class Task(val id: String) : Does
}

/** What a plugin's cards are drawn with (`CardLook` in apps/web/src/mobile/widget-data.ts): the variables plugins know the
 * look by, light and dark, as JSON, and the plugin's style `sheet`. */
data class CardDress(val light: String, val dark: String, val sheet: String)

/** Draws the cards' HTML, which only a web page can (docs/android/widgets.md#插件卡片), as pictures: in a WebView shown
 * nowhere, with nothing of theirs run in it and nothing loaded from the web. */
internal object CardPictures {
    /** A page as it is drawn: `wide` and `high` in pixels, its text `zoom` percent of its size. */
    private data class Page(val document: String, val wide: Int, val high: Int, val zoom: Int)

    /** What each widget was last drawn as, for what comes again unchanged while it is still being shown (`CardShown`): not
     * kept for that alone, megabytes each. */
    private val drawn = mutableMapOf<Int, Map<Page, WeakReference<Drawn>>>()
    private val drawing = Mutex()

    /** `html` in each of the sizes the widget `id` has on the home screen, in the colours of `look`; none should the phone's
     * WebView not come to it, the card being drawn without its HTML then. */
    suspend fun of(context: Context, id: Int, html: String, dress: CardDress, look: Look, dark: Pair<Boolean, Boolean>): Map<DpSize, CardPicture>? = drawing.withLock {
        val metrics = context.resources.displayMetrics
        val sizes = if (folds) named(context, id) else sizesHeld(context, id)?.toList().orEmpty().distinct()
        // Both pictures of each size go to the launcher at once, which takes one and a half screens of pixels.
        val pixels = sizes.sumOf { (it.width.value * it.height.value * metrics.density * metrics.density).toDouble() } * if (dark.first == dark.second) 1 else 2
        val density = metrics.density * sqrt((metrics.widthPixels * metrics.heightPixels * 1.2 / pixels).coerceAtMost(1.0)).toFloat()
        val zoom = (100 * context.resources.configuration.fontScale * look.scale).roundToInt()
        val pages = sizes.associateWith { size ->
            val page = { night: Boolean -> Page(document(html, dress.sheet, if (night) dress.dark else dress.light, look), (size.width.value * density).roundToInt(), (size.height.value * density).roundToInt(), zoom) }
            page(dark.first) to page(dark.second)
        }
        val wanted = pages.values.flatMap { it.toList() }.distinct()
        val was = drawn[id].orEmpty().filterKeys(wanted::contains)
        val now = mutableMapOf<Page, Drawn>()
        for (page in wanted) {
            now[page] = was[page]?.get() ?: draw(context, page, density) ?: return null
            // Each as it comes: given up halfway, the card having changed again, the next goes on from those.
            drawn[id] = was + now.mapValues { WeakReference(it.value) }
        }
        pages.mapValues { (_, by) -> CardPicture(now.getValue(by.first), now.getValue(by.second)) }
    }

    /** The sizes the launcher of a phone that folds names for the widget `id`, as Glance draws one for each. */
    private fun named(context: Context, id: Int): List<DpSize> {
        val options = AppWidgetManager.getInstance(context).getAppWidgetOptions(id)
        val named = BundleCompat.getParcelableArrayList(options, AppWidgetManager.OPTION_APPWIDGET_SIZES, SizeF::class.java)?.takeIf { it.isNotEmpty() }
        return named?.map { DpSize(it.width.dp, it.height.dp) }?.distinct() ?: sizesHeld(context, id)?.toList().orEmpty().distinct()
    }

    /** The page of `html`: as the app draws a card (`views/plugin-cards.tsx`), but as high as the widget; the text in one's own
     * colour, should `look` have one. */
    private fun document(html: String, sheet: String, variables: String, look: Look): String {
        val known = JSONObject(variables).let { v -> v.keys().asSequence().associateWith(v::getString) }
        val own = look.text.takeIf { it != "auto" }?.let(::color)
        val faint = { c: Color, a: Float -> "rgba(${(c.red * 255).roundToInt()}, ${(c.green * 255).roundToInt()}, ${(c.blue * 255).roundToInt()}, $a)" }
        val inks = own?.let { mapOf("--nt-text" to faint(it, 1f), "--nt-text-variant" to faint(it, 0.7f), "--nt-outline" to faint(it, 0.5f), "--nt-outline-variant" to faint(it, 0.15f)) }.orEmpty()
        return """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>:root { ${(known + inks).entries.joinToString(" ") { (name, value) -> "$name: $value;" }} --nt-card-padding-x: 14px; --nt-card-padding-y: 12px; }
html, body { height: 100%; margin: 0; }
body { box-sizing: border-box; padding: 12px 14px; overflow: hidden; color: var(--nt-text); font: var(--nt-font-weight) 15px/1.5 var(--nt-font); }
.own { height: 100%; container-type: inline-size; }</style>
<style>$sheet</style></head><body><div class="own">$html</div></body></html>"""
    }

    /** `page` as it looks, none should it take too long. */
    @SuppressLint("SetJavaScriptEnabled")
    private suspend fun draw(context: Context, page: Page, density: Float): Drawn? = withContext(Dispatchers.Main) {
        val start = SystemClock.elapsedRealtime()
        val web = WebView(context)
        try {
            withTimeoutOrNull(DRAW_MS) {
                web.settings.apply {
                    // For `BUTTONS` alone: the document lets no script of the card's run.
                    javaScriptEnabled = true
                    blockNetworkLoads = true
                    allowFileAccess = false
                    allowContentAccess = false
                    textZoom = page.zoom
                }
                web.setBackgroundColor(Paint.TRANSPARENT)
                web.isVerticalScrollBarEnabled = false
                web.isHorizontalScrollBarEnabled = false
                // Drawn to a picture, not by the screen's hardware.
                web.setLayerType(View.LAYER_TYPE_SOFTWARE, null)
                val screen = context.resources.displayMetrics.density
                val (wide, high) = (page.wide / density * screen).roundToInt() to (page.high / density * screen).roundToInt()
                web.measure(View.MeasureSpec.makeMeasureSpec(wide, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(high, View.MeasureSpec.EXACTLY))
                web.layout(0, 0, wide, high)
                suspendCancellableCoroutine { shown ->
                    web.webViewClient = object : WebViewClient() {
                        override fun onPageFinished(view: WebView, url: String) = view.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
                            override fun onComplete(requestId: Long) {
                                // The HTML may have the page go on elsewhere, which finishes too.
                                if (shown.isActive) shown.resume(Unit)
                            }
                        })
                    }
                    web.loadDataWithBaseURL(null, page.document, "text/html", "utf-8", null)
                }
                val buttons = suspendCancellableCoroutine { read -> web.evaluateJavascript(BUTTONS) { read.resume(buttons(JSONArray(it))) } }
                val bitmap = Bitmap.createBitmap(page.wide, page.high, Bitmap.Config.ARGB_8888).also { picture ->
                    val canvas = Canvas(picture)
                    canvas.scale(density / screen, density / screen)
                    // As the widget's corners, which only Android 12 and later cut what is on it by.
                    val radius = context.resources.getDimension(R.dimen.widget_radius)
                    canvas.clipPath(Path().apply { addRoundRect(0f, 0f, wide.toFloat(), high.toFloat(), radius, radius, Path.Direction.CW) })
                    web.draw(canvas)
                    // Told to be larger than it is, it takes all the room there is for it in its own shape (`widget_picture`). Once
                    // it is drawn, which goes by this too.
                    picture.density = (density * DisplayMetrics.DENSITY_DEFAULT / 2).roundToInt()
                }
                Drawn(bitmap, buttons)
            }.also { RunLog.say(if (it == null) "a card's picture has not come in $DRAW_MS ms" else "a card's picture of ${(page.wide / density).roundToInt()} by ${(page.high / density).roundToInt()} dp drawn in ${SystemClock.elapsedRealtime() - start} ms") }
        } finally {
            web.destroy()
        }
    }

    private const val DRAW_MS = 5_000L

    /** The card's buttons, those in others last, on top: where each shows, cut off by what it is in as it is drawn. */
    private const val BUTTONS = """[...document.querySelectorAll("[data-action], [data-open], [data-shortcut], [data-task], [data-done]")].flatMap((e) => {
  const { left, top, right, bottom } = e.getBoundingClientRect();
  const at = [Math.max(0, left), Math.max(0, top), Math.min(innerWidth, right), Math.min(innerHeight, bottom)];
  for (let on = e.parentElement; on; on = on.parentElement) {
    if (getComputedStyle(on).overflow === "visible") continue;
    const box = on.getBoundingClientRect();
    at.splice(0, 4, Math.max(at[0], box.left), Math.max(at[1], box.top), Math.min(at[2], box.right), Math.min(at[3], box.bottom));
  }
  const style = getComputedStyle(e);
  const corner = style.borderTopLeftRadius;
  const round = e.localName === "circle" || (corner.endsWith("%") ? parseFloat(corner) >= 50 : 2 * parseFloat(corner) + 1 >= Math.min(right - left, bottom - top));
  return at[0] < at[2] && at[1] < at[3] && style.visibility === "visible" ? [{ ...e.dataset, label: e.getAttribute("aria-label") || e.textContent.trim(), round, at }] : [];
})"""

    private fun buttons(read: JSONArray) = (0 until read.length()).map(read::getJSONObject).map { b ->
        val at = b.getJSONArray("at")
        val side = { i: Int -> at.getDouble(i).toFloat() }
        val of = { name: String -> if (b.has(name)) b.getString(name) else null }
        val does = of("open")?.let { CardButton.Open(it, of("item")) }
            ?: of("shortcut")?.let { CardButton.Shortcut(it, of("item")) }
            ?: of("task")?.let { CardButton.Task(it) }
            ?: of("done")?.let { CardButton.Done(it, of("due")) }
            ?: CardButton.Act(b.getString("action"))
        CardButton(does, b.getString("label"), b.getBoolean("round"), side(0), side(1), side(2), side(3))
    }
}
