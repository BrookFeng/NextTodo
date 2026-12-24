package cn.juniexd.nexttodo

import android.content.ContentResolver
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.content.IntentCompat
import com.getcapacitor.BridgeActivity
import com.getcapacitor.JSArray
import com.getcapacitor.CapConfig
import com.getcapacitor.JSObject
import com.getcapacitor.WebViewListener
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeParseException
import java.time.temporal.ChronoUnit
import org.json.JSONObject

/** The quick add card over another app (docs/android.md#快速添加小窗): the web app's page `/quick-add`
 * in a window of its own, the app it was opened over showing dimmed behind it. Opened by the widget's
 * `+`, the app's shortcut, the Quick Settings tile, and what other apps share. */
class QuickAddActivity : BridgeActivity() {
    private var motion: QuickAddMotion? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(NextTodoPlugin::class.java)
        // 自用：首次加载直接打开快速添加页，避免 Capacitor 先载入默认首页再换页。
        config = quickAddConfig()
        super.onCreate(savedInstanceState)
        // Without a WebView, Capacitor shows its error page and makes no bridge.
        if (bridge == null) return
        OldWebView.version(this)?.let { return OldWebView.show(this, it) }
        bridge.webView.setBackgroundColor(Color.TRANSPARENT)
        // 自用：仿 GestureEVO 的自绘弹窗动画，系统窗口转场已关闭。
        motion = QuickAddMotion(this, bridge)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = hideWithAnimation {
                finish()
                @Suppress("DEPRECATION")
                overridePendingTransition(0, 0)
            }
        })
        bridge.addWebViewListener(object : WebViewListener() {
            override fun onPageCommitVisible(view: WebView, url: String) {
                if (Uri.parse(url).path == PAGE) motion?.show()
            }
        })
        if (Uri.parse(bridge.webView.url ?: "").path == PAGE) motion?.show()
    }

    /** 自用：按 GestureEVO 的退场曲线淡出后，再交回调用方收起/关闭卡片。 */
    fun hideWithAnimation(onEnd: () -> Unit) {
        val m = motion
        if (m == null) onEnd() else m.hide(onEnd)
    }

    override fun onDestroy() {
        motion?.release()
        motion = null
        super.onDestroy()
    }

    /** 自用：沿用默认 Capacitor 配置，只把起始路径设为快速添加页，保留混合内容、插件等全部设置。 */
    private fun quickAddConfig(): CapConfig {
        val json = JSONObject(assets.open("capacitor.config.json").bufferedReader().use { it.readText() })
        val server = json.optJSONObject("server") ?: JSONObject().also { json.put("server", it) }
        server.put("appStartPath", startPath())
        @Suppress("DEPRECATION")
        return CapConfig(assets, json)
    }

    /** 自用：快速添加页的起始路径，与 `open` 带同样的参数。 */
    private fun startPath(): String {
        val built = Uri.parse("https://localhost").buildUpon().path(PAGE).appendQueryParameter("add", "")
        intent.getStringExtra(INTO)?.let { built.appendQueryParameter(INTO, it) }
        intent.getStringExtra(ON)?.let { parsed(it, LocalDate::parse) }?.let { on ->
            built.appendQueryParameter(ON, on.toString())
            intent.getStringExtra(AT)?.let { parsed(it, LocalTime::parse) }?.let { at ->
                built.appendQueryParameter(AT, at.truncatedTo(ChronoUnit.MINUTES).toString())
            }
        }
        return built.build().let { "${it.path}?${it.query}" }
    }

    /** Opened again while still here, behind a window that did not cover it all: anew, with what is
     * shared now. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Capacitor hands the intent it started with here too, as it starts.
        if (bridge == null || intent === getIntent()) return
        setIntent(intent)
        open()
    }

    /** The page, with `?add` for typing at once, the keyboard up; `into`, the folder it adds to, from a widget that shows
     * one; `on`, the day it adds to, when opened from a day of the “一周” or “时间轴” widget; and `at`, the time on it, from
     * an hour of the latter. */
    private fun open() {
        // From another app, as the activity is exported for sharing, they may be anything.
        val on = intent.getStringExtra(ON)?.let { parsed(it, LocalDate::parse) }
        val at = on?.let { intent.getStringExtra(AT)?.let { parsed(it, LocalTime::parse) } }
        val url = Uri.parse(bridge.appUrl).buildUpon().path(PAGE).appendQueryParameter("add", "")
        intent.getStringExtra(INTO)?.let { url.appendQueryParameter("into", it) }
        on?.let { url.appendQueryParameter("on", it.toString()) }
        at?.let { url.appendQueryParameter("at", it.truncatedTo(ChronoUnit.MINUTES).toString()) }
        bridge.webView.loadUrl(url.build().toString())
    }

    private fun <T> parsed(text: String, parse: (String) -> T): T? =
        try {
            parse(text)
        } catch (e: DateTimeParseException) {
            null
        }

    /** Capacitor's theme, opaque, put in place as it starts: this one's instead. */
    override fun setTheme(resid: Int) = super.setTheme(R.style.QuickAdd)

    /** What another app shared, for the page to add, once: the text, with the subject first, a web
     * page's title say; the files, copied into the cache for the page to fetch, but for those larger
     * than `max` bytes and not of type `shrunk`, which is made smaller later; and, for one that could
     * not be read, why. A link, `nexttodo://add?text=…`, gives its text alone, as does text selected in
     * another app (`PROCESS_TEXT`). Null when nothing was shared, or it was taken already. */
    @Synchronized
    fun takeShared(max: Long, shrunk: String?): JSObject? {
        val linked = intent.action == Intent.ACTION_VIEW && intent.data?.host == "add"
        val intent = intent.takeIf { linked || it.action in listOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE, Intent.ACTION_PROCESS_TEXT) } ?: return null
        setIntent(Intent())
        val given = when {
            linked -> listOf(intent.data?.getQueryParameter("text"))
            intent.action == Intent.ACTION_PROCESS_TEXT -> listOf(intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString())
            else -> listOf(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
        }
        val text = given.filterNotNull()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
            .joinToString("\n")
        val uris = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> emptyList()
        }
        val dir = File(cacheDir, SHARED).apply { deleteRecursively() }
        val files = JSArray()
        val speaking = Language.speaking(this)
        uris.forEachIndexed { i, uri ->
            // Typed for lint, which reads it as a string otherwise.
            val nth: Int = i + 1
            if (!lent(uri)) {
                files.put(JSObject().put("error", speaking.getString(R.string.shared_file_refused, nth)))
                return@forEachIndexed
            }
            // Another app's file, gone or not to be read: the rest, and the text, still come.
            try {
                val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                } ?: uri.lastPathSegment ?: "file"
                val type = contentResolver.getType(uri) ?: ""
                // A folder each: two shared files may have the same name.
                val file = File(dir, "$i/${File(name).name}").apply { parentFile!!.mkdirs() }
                val whole = contentResolver.openInputStream(uri)!!.use { input ->
                    file.outputStream().use { copy(input, it, if (type == shrunk) Long.MAX_VALUE else max) }
                }
                if (whole) {
                    files.put(JSObject().put("path", file.path).put("name", file.name).put("type", type))
                } else {
                    file.delete()
                    files.put(JSObject().put("name", file.name).put("tooLarge", true))
                }
            } catch (e: Exception) {
                files.put(JSObject().put("error", forUser(speaking, speaking.getString(R.string.reading_shared_file, nth), e)))
            }
        }
        return JSObject().put("text", text).put("files", files)
    }

    /** Whether `uri` is what the sharing app lets this one read: not a file, nor content of this app's
     * own, which it could read anyway, whatever the sharing app may. */
    private fun lent(uri: Uri): Boolean {
        if (uri.scheme != ContentResolver.SCHEME_CONTENT) return false
        // Without the user it may start with, `0@`, which the content resolver takes off too.
        val authority = uri.authority?.substringAfterLast('@') ?: return false
        @Suppress("DEPRECATION") // From Android 13 the flags may also come as a long.
        return packageManager.resolveContentProvider(authority, 0)?.packageName != packageName
    }

    /** Copies `input` to `out`, up to `limit` bytes: false, having stopped there, when there is more. */
    private fun copy(input: InputStream, out: OutputStream, limit: Long): Boolean {
        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
        var left = limit
        while (true) {
            val n = input.read(buffer)
            if (n < 0) return true
            left -= n
            if (left < 0) return false
            out.write(buffer, 0, n)
        }
    }

    companion object {
        /** The card's page in the web app. */
        private const val PAGE = "/quick-add"

        /** The ID of the folder to add to, which the page checks. */
        const val INTO = "into"

        /** The day, `2026-11-26`, to add a task due on. */
        const val ON = "on"

        /** The time on it, `09:00`, to add a task due at. */
        const val AT = "at"

        /** Where shared files are copied, emptied at the next share. */
        private const val SHARED = "shared"
    }
}
