package cn.juniexd.nexttodo

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.MimeTypeMap
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import cn.juniexd.nexttodo.widget.CardCalls
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import org.json.JSONObject

/** The web app in a page with no window, `/background`, which runs the backgrounds of plugins with cards on the home screen as
 * those are tapped or out of date while the app's own page isn't there (docs/android/widgets.md#卡片上的按钮). Capacitor makes
 * no page without an activity, so this one has a bridge of its own to the same plugin, as the HarmonyOS app has
 * (`apps/web/src/capacitor.ts`). Used on the main thread. */
@SuppressLint("StaticFieldLeak")
object BackPage {
    private const val ORIGIN = "https://localhost"

    /** How long it stays for another call, a second tap say, which then finds it loaded. */
    private const val STAYS_MS = 60_000L

    private var page: Page? = null

    /** Whether the app's own page has come, which this one makes way for. */
    private var leaving = false
    private val main = Handler(Looper.getMainLooper())
    private val closing = Runnable(::close)

    /** Whether it is there: with the plugins' backgrounds, which are in one page at a time. */
    val there get() = page != null

    /** Hands `call` (`CardCalls`) to the page, made should it not be there. */
    fun call(context: Context, call: JSObject) {
        main.removeCallbacks(closing)
        (page ?: Page(context).also { page = it }).tell(NextTodoPlugin.CARD_CALL, call)
    }

    /** What it was called for is done: it stays a while for more, or goes. */
    fun rest() {
        if (!there) return
        main.removeCallbacks(closing)
        if (leaving) close() else main.postDelayed(closing, STAYS_MS)
    }

    /** The app's own page has come: this one goes, once what it was called for is done. */
    fun makeWay() {
        leaving = there
        if (!CardCalls.waiting) close()
    }

    private fun close() {
        main.removeCallbacks(closing)
        page?.close()
        page = null
        leaving = false
    }

    @SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
    private class Page(private val context: Context) {
        private val plugin = Windowless(context)

        /** Runs the plugin's calls in turn, as Capacitor does. */
        private val calls = Executors.newSingleThreadExecutor()

        /** The events the page listens for, and those that came before it did. */
        private val heard = mutableSetOf<String>()
        private val early = mutableListOf<Pair<String, JSObject>>()
        private var reply: JavaScriptReplyProxy? = null

        private val web = WebView(context)

        fun close() {
            web.destroy()
            calls.shutdown()
        }

        init {
            web.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                // As the app's page (capacitor.config.ts): a server on plain HTTP counts as such.
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                allowFileAccess = false
                allowContentAccess = false
            }
            web.webViewClient = Files(context)
            // For the app's own page alone: plugins' frames are of no origin.
            WebViewCompat.addWebMessageListener(web, "NextTodoAndroid", setOf(ORIGIN)) { _, message, _, mainFrame, proxy ->
                if (!mainFrame) return@addWebMessageListener
                reply = proxy
                called(JSONObject(message.data!!))
            }
            web.loadUrl("$ORIGIN/background")
        }

        fun tell(event: String, data: JSObject) {
            if (event in heard) send(JSONObject().put("event", event).put("data", data)) else early += event to data
        }

        /** On any thread. */
        private fun send(message: JSONObject) = main.post { if (page === this) reply!!.postMessage(message.toString()) }

        private fun answer(id: Int, value: Any?) = send(JSONObject().put("id", id).put("answer", JSONObject().put("value", value)))
        private fun fail(id: Int, message: String?, code: String?) = send(JSONObject().put("id", id).put("answer", JSONObject().put("error", message ?: "failed").put("code", code)))

        private fun called(call: JSONObject) {
            val id = call.getInt("id")
            val method = call.getString("method")
            val args = JSObject(call.getJSONObject("args").toString())
            if (method == "addListener") {
                val event = args.getString("eventName")!!
                heard += event
                answer(id, null)
                early.filter { it.first == event }.forEach { tell(event, it.second) }
                early.removeAll { it.first == event }
                return
            }
            calls.execute {
                when (call.getString("plugin")) {
                    "NextTodo" -> plugin.call(method, Call(id, method, args))
                    "Preferences" -> answer(id, preferences(method, args.getString("key")!!, args.getString("value")))
                    "Http" -> Thread {
                        try {
                            answer(id, request(args))
                        } catch (e: IOException) {
                            fail(id, e.javaClass.simpleName, null)
                        }
                    }.start()
                    // Capacitor's `App`: never in front.
                    else -> answer(id, JSONObject().put("isActive", false))
                }
            }
        }

        /** As Capacitor's plugin of the name, whose entries the native parts read too. */
        private fun preferences(method: String, key: String, value: String?): JSONObject? {
            val prefs = Server.prefs(context)
            return when (method) {
                "get" -> JSONObject().put("value", prefs.getString(key, null) ?: JSONObject.NULL)
                "set" -> null.also { prefs.edit().putString(key, value).apply() }
                else -> null.also { prefs.edit().remove(key).apply() }
            }
        }

        private inner class Call(private val id: Int, method: String, args: JSObject) : PluginCall(null, "NextTodo", "$id", method, args) {
            override fun resolve(data: JSObject?) {
                answer(id, data)
            }

            override fun resolve() {
                answer(id, null)
            }

            override fun reject(msg: String?, code: String?, ex: Exception?, data: JSObject?) {
                fail(id, msg, code)
            }
        }
    }

    /** The app's plugin where there is no activity, nor Capacitor's bridge. */
    private class Windowless(private val app: Context) : NextTodoPlugin() {
        override fun getContext() = app

        override fun mayAsk() = false

        fun call(method: String, call: PluginCall) {
            val run = NextTodoPlugin::class.java.getMethod(method, PluginCall::class.java)
            check(run.isAnnotationPresent(PluginMethod::class.java)) { "$method is no plugin method" }
            run.invoke(this, call)
        }
    }

    /** Gives the page the files of the web build that last ran, and any other address of the app's the page itself. */
    private class Files(private val context: Context) : WebViewClient() {
        private val build = WebUpdate.proven(context)

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (url.scheme != "https" || url.authority != "localhost") return null
            val path = url.pathSegments.joinToString("/")
            val file = if ('.' in url.lastPathSegment.orEmpty()) path else "index.html"
            return try {
                if (".." in url.pathSegments) throw IOException("outside the build")
                val data = build?.let { File(it, file).inputStream() } ?: context.assets.open("public/$file")
                WebResourceResponse(MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.substringAfterLast('.')) ?: "application/octet-stream", "utf-8", data)
            } catch (_: IOException) {
                WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            RunLog.say("the page with no window's process is gone, ${if (detail.didCrash()) "crashed" else "killed"}")
            close()
            return true
        }
    }

    /** A request to the server, as CapacitorHttp makes them: past the page's own `fetch`, which the server would need CORS for. */
    private fun request(args: JSObject): JSONObject {
        val c = URL(args.getString("url")).openConnection() as HttpURLConnection
        try {
            c.requestMethod = args.getString("method")
            c.connectTimeout = args.getInt("connectTimeout")
            c.readTimeout = args.getInt("readTimeout")
            args.getJSObject("headers")?.let { h -> h.keys().forEach { c.setRequestProperty(it, h.getString(it)) } }
            args.getString("data")?.let { data ->
                c.doOutput = true
                c.outputStream.use { it.write(data.toByteArray()) }
            }
            val status = c.responseCode
            val body = (if (status >= 400) c.errorStream else c.inputStream)?.use { it.readBytes().decodeToString() }.orEmpty()
            val headers = JSONObject(c.headerFields.filterKeys { it != null }.mapValues { (_, v) -> v.joinToString(", ") })
            return JSONObject().put("status", status).put("headers", headers).put("data", body)
        } finally {
            c.disconnect()
        }
    }
}
