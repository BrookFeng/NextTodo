package cn.juniexd.nexttodo

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.res.Configuration
import android.graphics.drawable.GradientDrawable
import android.os.SystemClock
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.webkit.WebView
import androidx.appcompat.widget.AppCompatEditText
import androidx.compose.ui.graphics.toArgb
import androidx.coordinatorlayout.widget.CoordinatorLayout
import androidx.core.content.edit
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.widget.doAfterTextChanged
import cn.juniexd.nexttodo.widget.Widget
import org.json.JSONObject

/** The quick add card until its page is there, half a second or more after the window (docs/android.md#快速添加小窗): behind the
 * page, its sheet as the page draws it at first, with nothing on it; and a field no one sees, which has the keyboard come with
 * the window. The card, the page on it, moves up with the keyboard. */
class FirstCard(activity: Activity, private val page: WebView) : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
    private val prefs = prefs(activity)
    private val decor = activity.window.decorView
    private val card = page.parent as CoordinatorLayout
    private val sheet = View(activity)
    private val field = Field(activity, page.id)

    /** How far up the window is to be covered from below, the keyboard there. */
    private var top = 0

    /** When something was last typed, since the phone started. */
    private var typedAt = 0L

    init {
        val dp = activity.resources.displayMetrics.density
        val round = 28 * dp
        sheet.background = GradientDrawable().apply {
            setColor(prefs.getInt(color(activity), Widget.palettes(activity).onto(!night(activity)).surface.toArgb()))
            cornerRadii = floatArrayOf(round, round, round, round, 0f, 0f, 0f, 0f)
        }
        val height = ((prefs.getFloat(BAR, 91f) + 24) * dp).toInt()
        // On behind the keyboard, which can lag a little.
        val behind = (200 * dp).toInt()
        card.addView(sheet, 0, CoordinatorLayout.LayoutParams(MATCH_PARENT, height + behind).apply { gravity = Gravity.BOTTOM; bottomMargin = -behind })
        for (view in generateSequence(card as ViewGroup) { it.parent as? ViewGroup }) {
            view.clipChildren = false
            view.clipToPadding = false
        }
        // While there is no keyboard, higher by the system's bar at the bottom, as the page's.
        ViewCompat.setOnApplyWindowInsetsListener(sheet) { _, insets ->
            val under = if (insets.isVisible(WindowInsetsCompat.Type.ime())) 0 else insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom
            sheet.layoutParams = sheet.layoutParams.apply { this.height = height + behind + under }
            insets
        }
        card.addView(field, 1, 1)
        field.doAfterTextChanged { typedAt = SystemClock.uptimeMillis() }
        ViewCompat.setWindowInsetsAnimationCallback(decor, this)
        field.requestFocus()
        WindowCompat.getInsetsController(activity.window, field).show(WindowInsetsCompat.Type.ime())
    }

    /** The page has focused its field: what is typed here goes in it, a word being spelled once it is, and it takes over, `then`,
     * at a pause, as what is typed while the keyboard turns to it is lost: at once where nothing was typed. */
    fun takeOver(then: () -> Unit) {
        val typed = field.text!!
        val idle = SystemClock.uptimeMillis() - typedAt
        if (typed.isNotEmpty() && (BaseInputConnection.getComposingSpanStart(typed) == -1 || idle > SPELLED_MS)) {
            page.evaluateJavascript("document.execCommand('insertText', false, ${JSONObject.quote(typed.toString())})", null)
            typed.clear()
        }
        if (typed.isNotEmpty() || idle < PAUSE_MS) {
            field.postDelayed({ takeOver(then) }, 50)
            return
        }
        then()
        // Later on: up to Android 10, the field gone while the keyboard turns to the page, it would turn to nothing and not come;
        // and the page may be drawn again as it comes, gone for a moment, over its sheet all the same.
        page.postDelayed({
            card.removeView(field)
            card.removeView(sheet)
        }, 1000)
        page.evaluateJavascript("localStorage.getItem('nexttodo.cardBar')") { bar ->
            bar.trim('"').toFloatOrNull()?.let { prefs.edit { putFloat(BAR, it) } }
        }
    }

    // The window is laid out for the keyboard's full height as it starts to come.
    override fun onStart(animation: WindowInsetsAnimationCompat, bounds: WindowInsetsAnimationCompat.BoundsCompat): WindowInsetsAnimationCompat.BoundsCompat {
        top = covered(ViewCompat.getRootWindowInsets(card)!!)
        return bounds
    }

    override fun onProgress(insets: WindowInsetsCompat, running: List<WindowInsetsAnimationCompat>): WindowInsetsCompat {
        card.translationY = maxOf(0, top - covered(insets)).toFloat()
        return insets
    }

    // This once: coming back later, the keyboard may be for a page of the card's that fills the window from the top.
    override fun onEnd(animation: WindowInsetsAnimationCompat) {
        card.translationY = 0f
        if (ViewCompat.getRootWindowInsets(card)?.isVisible(WindowInsetsCompat.Type.ime()) == true) ViewCompat.setWindowInsetsAnimationCallback(decor, null)
    }

    /** How much of the window is covered from below: by the system's bar till the keyboard, coming over it, is higher. */
    private fun covered(insets: WindowInsetsCompat) = insets.getInsets(WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.systemBars()).bottom

    /** As the page's field, so that the keyboard stays as it is when that takes over. */
    @SuppressLint("ViewConstructor")
    private class Field(context: Context, private val of: Int) : AppCompatEditText(context) {
        init {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_WEB_EDIT_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            alpha = 0f
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO
        }

        override fun onCreateInputConnection(info: EditorInfo) = super.onCreateInputConnection(info).also {
            // Keyboards keep the language last typed in a field.
            info.fieldId = of
            info.imeOptions = EditorInfo.IME_ACTION_DONE or EditorInfo.IME_FLAG_NO_FULLSCREEN or EditorInfo.IME_FLAG_NO_EXTRACT_UI
        }
    }

    companion object {
        /** The height of the page's quick add bar, as it last was, in its pixels. */
        private const val BAR = "bar"

        private const val PAUSE_MS = 300

        /** After so long without a change, letters are no word being spelled. */
        private const val SPELLED_MS = 1000

        private fun prefs(context: Context) = context.getSharedPreferences("quick-add", Context.MODE_PRIVATE)

        private fun night(context: Context) = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

        private fun color(context: Context) = if (night(context)) "night" else "day"

        /** Keeps the colour of the app's page, the sheet's too, for the system light or dark as it is: the app can be set otherwise. */
        fun keepColor(context: Context, color: Int) = prefs(context).edit { putInt(color(context), color) }
    }
}
