package cn.juniexd.nexttodo

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.graphics.fonts.FontStyle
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
            val fonts = drawnIn(webView.context).mapIndexedNotNull { i, (font, letters) -> told(webView.context, origin, i, font, letters) }
            urls = fonts.map { it.getString("url") }.toSet()
            WebViewCompat.addDocumentStartJavaScript(webView, "globalThis.chosenFonts = ${JSONArray(fonts)};", setOf(origin))
        } catch (e: IOException) {
            // No room for a copy, say: the page goes without.
            RunLog.failed("fonts", e)
        }
    }

    /** The fonts the sample is drawn in, each with the letters of it that are. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun drawnIn(context: Context): List<Pair<Font, String>> {
        // By a view's own paint, once drawn: some makers put theirs in only there, not in the typefaces.
        val view = TextView(context).apply {
            text = SAMPLE
            measure(0, 0)
            layout(0, 0, measuredWidth, measuredHeight)
            draw(Canvas(createBitmap(1, 1)))
        }
        return SAMPLE.map(Char::toString).groupBy { TextRunShaper.shapeTextRun(it, 0, 1, 0, 1, 0f, 0f, false, view.paint).getFont(0) }.map { (font, letters) -> font to letters.joinToString("") }
    }

    /** What the page is told of `font`: where it can be read, the weights it has as CSS says them, and the letters it draws with
     * their sides as they are drawn, and in regular text by the system's list of fonts, which the WebView goes by: the weight set
     * for the phone alone makes no other font. Nothing of one in a file of several but the first, which a page can't use. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun told(context: Context, origin: String, i: Int, font: Font, letters: String): JSONObject? {
        // Every weight in one, by its table of them; else the page makes the others itself.
        val varies = word(font, 0) != "ttcf" && (0 until font.buffer.getShort(4)).any { word(font, 12 + 16 * it) == "fvar" }
        val weight = font.axes?.find { it.tag == "wght" }?.styleValue?.toInt()
        RunLog.say("font $i: $letters in ${font.file ?: "memory"}#${font.ttcIndex}, ${font.buffer.capacity()} bytes, ${if (varies) "weight ${weight ?: "as it is"} of many" else "one weight"}")
        if (font.ttcIndex > 0) return null
        val file = font.file?.takeIf(File::canRead) ?: copied(context, font, i)
        val listed = SystemFonts.getAvailableFonts().find { it.file == font.file && it.file != null && it.style == FontStyle() }
        val drawn = listOfNotNull(font, listed).map { sides(it, letters) }.distinct()
        return JSONObject()
            .put("url", origin + Bridge.CAPACITOR_FILE_START + Uri.encode(file.path, "/"))
            // Regular text comes out no lighter than the phone has it: CSS takes the closest weight there is.
            .put("weight", if (varies) "${weight?.coerceIn(100, 900) ?: 100} 900" else "normal")
            .put("text", letters)
            .put("drawn", JSONArray(drawn.map(::JSONArray)))
    }

    /** The four letters at `at` in the font's file. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun word(font: Font, at: Int) = CharArray(4) { font.buffer.get(at + it).toInt().toChar() }.concatToString()

    /** The left, top, right and bottom of each of `letters` in turn, in `font`. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun sides(font: Font, letters: String): List<Int> {
        val paint = Paint().apply {
            typeface = Typeface.CustomFallbackBuilder(FontFamily.Builder(font).build()).build()
            textSize = SIZE
        }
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
