package cn.juniexd.nexttodo

import android.content.Context
import android.graphics.fonts.Font
import android.graphics.fonts.SystemFonts
import android.graphics.text.TextRunShaper
import android.os.Build
import android.webkit.WebView
import android.widget.TextView
import androidx.annotation.RequiresApi
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.getcapacitor.Bridge
import java.io.File
import org.json.JSONArray

/** The font the user chose for the phone, in a theme say, for the page's text too (docs/android.md#跟随系统的字体): makers
 * put it in the system's place in each app, while the WebView goes by the system's own list of fonts. It is what a
 * text of the app's own comes to be drawn in, which can be told from Android 12 on. */
object ChosenFont {
    /** A Chinese character and a Latin letter: often each of a font of its own. */
    private const val SAMPLE = "永a"

    /** Has the pages of `origin` in `webView` draw their text in it, before anything of theirs runs: the fonts go before
     * those the page names itself (`--chosen-font` in apps/web/src/styles/base.css), and take over as they are read. */
    fun use(webView: WebView, origin: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
        val fonts = chosen(webView.context).ifEmpty { return }
        val faces = JSONArray(fonts.map { (file, weights) -> JSONArray(listOf(origin + Bridge.CAPACITOR_FILE_START + file.path, weights)) })
        WebViewCompat.addDocumentStartJavaScript(webView, "(${SCRIPT})($faces)", setOf(origin))
    }

    private const val SCRIPT = """(faces) => {
  const names = faces.map(([url, weight], i) => {
    document.fonts.add(new FontFace("Chosen " + i, "url(" + JSON.stringify(url) + ")", { display: "swap", weight }));
    return '"Chosen ' + i + '",';
  });
  document.documentElement.style.setProperty("--chosen-font", names.join(" "));
}"""

    /** The files of the fonts the sample is drawn in that the system doesn't list, which the WebView finds by itself, each with
     * the weights it has, as CSS says them; not a file of several fonts, which a page can't use. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun chosen(context: Context): List<Pair<File, String>> {
        // A view's own: some makers put theirs in as a view draws, not in the typefaces.
        val view = TextView(context).apply { text = SAMPLE }.also { it.measure(0, 0) }
        val glyphs = TextRunShaper.shapeTextRun(SAMPLE, 0, SAMPLE.length, 0, SAMPLE.length, 0f, 0f, false, view.paint)
        val fonts = (0 until glyphs.glyphCount()).map(glyphs::getFont).distinct().filterNot { it.file?.path?.startsWith("/system/") == true }
        if (fonts.isEmpty()) return emptyList()
        val listed = SystemFonts.getAvailableFonts().mapNotNull { it.file }.toSet()
        return fonts.filter { it.file !in listed && word(it, 0) != "ttcf" }.mapIndexed { i, font -> (font.file?.takeIf(File::canRead) ?: copied(context, font, i)) to if (varies(font)) "100 900" else "normal" }
    }

    /** The four letters at `at` in the font's file. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun word(font: Font, at: Int) = CharArray(4) { font.buffer.get(at + it).toInt().toChar() }.concatToString()

    /** Whether it has every weight in one, by its table of them; the page makes the others bolder itself. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun varies(font: Font) = (0 until font.buffer.getShort(4)).any { word(font, 12 + 16 * it) == "fvar" }

    /** One read from no file the page could: a copy of its own, made again only as it is another. */
    @RequiresApi(Build.VERSION_CODES.S)
    private fun copied(context: Context, font: Font, i: Int): File {
        val file = File(context.cacheDir, "chosen-font-$i")
        val data = font.buffer.duplicate().apply { rewind() }
        if (file.length() != data.remaining().toLong()) file.outputStream().channel.use { it.write(data) }
        return file
    }
}
