package cn.juniexd.nexttodo

import android.graphics.Color
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsCompat.Type
import com.getcapacitor.Bridge
import com.getcapacitor.WebViewListener

/** Has the page of `bridge` run under the system's bars, and tells it in CSS variables how far they reach over it
 * (docs/android.md#结构). Capacitor's SystemBars does so with WebView 140 and later alone: it keeps the page out from under
 * the bars with those before, for the pages that go by `env()`, which is wrong there; ours goes by the variables. */
class PageInsets(private val bridge: Bridge) {
    private var over = Insets.NONE

    init {
        // As Android 15 has it of itself. The bars' icons go by the page (`NextTodoPlugin.setSystemBars`).
        val clear = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        bridge.activity.enableEdgeToEdge(clear, clear)
        ViewCompat.setOnApplyWindowInsetsListener(bridge.activity.window.decorView) { decor, insets ->
            val bars = Type.systemBars() or Type.displayCutout()
            val keyboard = insets.isVisible(Type.ime())
            // The page ends where the keyboard starts, the bar at the bottom being under the keyboard then.
            decor.setPadding(0, 0, 0, if (keyboard) insets.getInsets(Type.ime()).bottom else 0)
            over = insets.getInsets(bars).run { if (keyboard) Insets.of(left, top, right, 0) else this }
            tell(bridge.webView)
            WindowInsetsCompat.Builder(insets).setInsets(bars, over).build()
        }
        // Each page anew. Posted: the bridge, once made, drops the listeners added as its plugins load.
        bridge.webView.post {
            bridge.addWebViewListener(object : WebViewListener() {
                override fun onPageCommitVisible(view: WebView, url: String) = tell(view)
            })
        }
    }

    private fun tell(page: WebView) {
        val density = page.resources.displayMetrics.density
        val sides = listOf("top" to over.top, "right" to over.right, "bottom" to over.bottom, "left" to over.left)
        page.evaluateJavascript(
            sides.joinToString("") { (side, px) -> "document.documentElement.style.setProperty('--safe-area-inset-$side', '${px / density}px');" },
            null,
        )
    }
}
