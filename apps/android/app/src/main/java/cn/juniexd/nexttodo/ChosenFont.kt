package cn.juniexd.nexttodo

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.graphics.fonts.FontStyle
import android.graphics.fonts.FontVariationAxis
import android.graphics.fonts.SystemFonts
import android.graphics.text.TextRunShaper
import android.net.Uri
import android.os.Build
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.widget.TextView
import androidx.annotation.RequiresApi
import androidx.core.graphics.createBitmap
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.getcapacitor.Bridge
import java.io.File
import java.io.IOException
import java.nio.channels.FileChannel
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject

/** The font chosen for the phone, by the user in a theme say or by its maker, for the page's text too
 * (docs/android.md#跟随系统的字体): makers put it in the system's place in each app, which the WebView knows nothing of. It is
 * what a text of the app's own comes to be drawn in, which can be told from Android 12 on. */
object ChosenFont {
    /** Latin letters and Chinese characters, often each in a font of its own: enough to tell fonts apart by. */
    private const val SAMPLE = "RgQ4一口国人"

    /** What they are measured at: over 256, Skia measures letters at 64 and scales that up. */
    private const val SIZE = 250f

    /** Where the pages were told they can read them; asked for on another thread. */
    @Volatile private var urls = emptySet<String>()

    /** Lets plugins' frames, of no origin, read the fonts too: `response` to a request for `url`. */
    fun share(url: Uri, response: WebResourceResponse?) = response?.apply {
        if (url.toString() in urls) responseHeaders = responseHeaders.orEmpty() + ("Access-Control-Allow-Origin" to "*")
    }

    /** Tells the pages of `origin` in `webView` which fonts those are, before anything of theirs runs: they take up those
     * they don't draw their text in by themselves (apps/web/src/chosen-font.ts). */
    fun tell(webView: WebView, origin: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return RunLog.say("fonts: not to be told here")
        try {
            val paint = paint(webView.context)
            val fonts = drawnIn(paint).mapIndexedNotNull { i, (font, letters) -> told(webView.context, origin, i, font, letters, paint) }
            urls = fonts.map { it.getString("url") }.toSet()
            WebViewCompat.addDocumentStartJavaScript(webView, "globalThis.chosenFonts = ${JSONArray(fonts)};", setOf(origin))
        } catch (e: IOException) {
            // No room for a copy, say: the page goes without.
            RunLog.failed("fonts", e)
        }
    }

    /** What a text of the app's own is drawn with: a view's paint, once it is drawn, as some makers put their font in only there,
     * not in the typefaces. */
    private fun paint(context: Context): Paint {
        val view = TextView(context).apply {
            text = SAMPLE
            measure(0, 0)
            layout(0, 0, measuredWidth, measuredHeight)
            draw(Canvas(createBitmap(1, 1)))
        }
        return Paint(view.paint).apply { textSize = SIZE }
    }

    /** The fonts the sample is drawn in, each with the letters of it that are. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun drawnIn(paint: Paint): List<Pair<Font, String>> =
        SAMPLE.map(Char::toString).groupBy { TextRunShaper.shapeTextRun(it, 0, 1, 0, 1, 0f, 0f, false, paint).getFont(0) }.map { (font, letters) -> font to letters.joinToString("") }

    /** What the page is told of `font`: where it can be read, the weights it has as CSS says them, how wide it is drawn where a
     * font has widths, and the letters it draws with their sides as they are drawn, and in regular text by the system's list of
     * fonts, which the WebView goes by: the weight set for the phone alone makes no other font. Nothing of one in a file of several
     * but the first, which a page can't use. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun told(context: Context, origin: String, i: Int, font: Font, letters: String, paint: Paint): JSONObject? {
        val own = axes(font)
        val set = font.axes?.associate { it.tag to it.styleValue }.orEmpty()
        // Every weight in one; else the page makes the others itself. What a typeface was built with, Android 17 tells by its
        // style alone.
        val varies = "wght" in own
        val weight = set["wght"] ?: font.style.weight.toFloat()
        // Drawn at another width by a page, which takes every font for one of 100, unless told.
        val width = own["wdth"]?.let { width(font, weight, it, letters, paint.measureText(letters)) }
        RunLog.say("font $i: $letters in ${font.file ?: "memory"}#${font.ttcIndex}, ${font.buffer.capacity()} bytes, axes $own set to $set, drawn $weight heavy and ${width ?: "as"} wide")
        if (font.ttcIndex > 0) return null
        val file = font.file?.takeIf(File::canRead) ?: copied(context, font, i)
        val listed = SystemFonts.getAvailableFonts().find { it.file == font.file && it.file != null && it.style == FontStyle() }
        val drawn = listOfNotNull(font, listed).map { sides(it, letters) }.distinct()
        return JSONObject()
            .put("url", origin + Bridge.CAPACITOR_FILE_START + Uri.encode(file.path, "/"))
            // Regular text comes out no lighter than the phone has it: CSS takes the closest weight there is.
            .put("weight", if (varies) "${weight.toInt().coerceIn(100, 900)} 900" else "normal")
            .put("width", width)
            .put("text", letters)
            .put("drawn", JSONArray(drawn.map(::JSONArray)))
    }

    /** What can be set of a font: from the `least` to the `most`, `own` unless it is set. */
    private data class Axis(val least: Float, val own: Float, val most: Float)

    /** What can be set of the font, by its file's table of them, `wght` and `wdth` say: nothing of a font of one shape, nor of one
     * in a file of several. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun axes(font: Font): Map<String, Axis> {
        val file = font.buffer
        val table = (0 until file.getShort(4)).map { 12 + 16 * it }.takeIf { word(font, 0) != "ttcf" }?.find { word(font, it) == "fvar" } ?: return emptyMap()
        val at = file.getInt(table + 8)
        val number = { i: Int -> file.getInt(i) / 65536f }
        return (0 until file.getShort(at + 8)).map { at + file.getShort(at + 4) + it * file.getShort(at + 10) }.associate { word(font, it) to Axis(number(it + 4), number(it + 8), number(it + 12)) }
    }

    /** Which of its `widths` `font` is drawn at, `letters` in `weight` coming out `drawn` long: Android doesn't always tell of one
     * a maker set. Its own, or found by halves. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun width(font: Font, weight: Float, widths: Axis, letters: String, drawn: Float): Int {
        val long = { width: Float ->
            val set = arrayOf(FontVariationAxis("wdth", width), FontVariationAxis("wght", weight))
            paint(Font.Builder(font).setFontVariationSettings(set).build()).measureText(letters)
        }
        if (long(widths.own) == drawn) return widths.own.roundToInt()
        var (least, most) = widths.least to widths.most
        repeat(8) {
            val half = (least + most) / 2
            if (long(half) < drawn) least = half else most = half
        }
        return most.roundToInt()
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private fun paint(font: Font) = Paint().apply {
        typeface = Typeface.CustomFallbackBuilder(FontFamily.Builder(font).build()).build()
        textSize = SIZE
    }

    /** The four letters at `at` in the font's file. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun word(font: Font, at: Int) = CharArray(4) { font.buffer.get(at + it).toInt().toChar() }.concatToString()

    /** The left, top, right and bottom of each of `letters` in turn, in `font`. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun sides(font: Font, letters: String): List<Int> {
        val paint = paint(font)
        return letters.flatMap { letter ->
            val box = Rect().also { paint.getTextBounds(letter.toString(), 0, 1, it) }
            listOf(box.left, box.top, box.right, box.bottom)
        }
    }

    /** One read from no file the page could: a copy of its own, made again only as it is another. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun copied(context: Context, font: Font, i: Int): File {
        val file = File(context.cacheDir, "chosen-font-$i")
        val data = font.buffer.duplicate().apply { rewind() }
        val kept = file.isFile && file.inputStream().channel.use { it.map(FileChannel.MapMode.READ_ONLY, 0, it.size()) == data }
        if (!kept) file.outputStream().channel.use { it.write(data) }
        return file
    }
}
