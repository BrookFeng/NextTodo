package cn.juniexd.nexttodo

import android.animation.ValueAnimator
import android.graphics.drawable.ColorDrawable
import android.view.animation.Interpolator
import android.view.animation.PathInterpolator
import androidx.core.animation.addListener
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.Bridge

/**
 * 自用：仿 GestureEVO QuickSearchMotionController 的快速添加弹窗动画。
 * 系统窗口转场关闭，卡片透明度与背景遮罩由 ValueAnimator 按 EVO 的曲线驱动；
 * 保留 adjustResize，让网页卡片逐帧随输入法动画上移，并在输入法动画帧上同步刷新，
 * 使弹窗与输入法一起出现、一起收起。
 */
internal class QuickAddMotion(
    private val activity: QuickAddActivity,
    private val bridge: Bridge,
) {
    private val web = bridge.webView
    private val root = web.parent as android.view.ViewGroup
    private val scrim = ColorDrawable(SCRIM_COLOR).apply { alpha = 0 }
    private val enterInterpolator: Interpolator = PathInterpolator(0.4f, 0f, 0.2f, 1f)
    private val exitInterpolator: Interpolator = PathInterpolator(0.4f, 0f, 1f, 1f)
    private val imeType = WindowInsetsCompat.Type.ime()
    private val settleIme = Runnable { finishImeMotion() }
    private var imeAnimation: WindowInsetsAnimationCompat? = null
    private var visibility = 0f
    private var animator: ValueAnimator? = null
    private var released = false

    init {
        web.alpha = 0f
        root.background = scrim
        ViewCompat.setWindowInsetsAnimationCallback(
            root,
            object : WindowInsetsAnimationCompat.Callback(
                WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE
            ) {
                override fun onPrepare(animation: WindowInsetsAnimationCompat) {
                    if (animation.typeMask and imeType != 0) {
                        root.removeCallbacks(settleIme)
                        imeAnimation = animation
                    }
                }

                override fun onStart(
                    animation: WindowInsetsAnimationCompat,
                    bounds: WindowInsetsAnimationCompat.BoundsCompat,
                ): WindowInsetsAnimationCompat.BoundsCompat {
                    if (animation === imeAnimation && animation.durationMillis >= 0) {
                        // Some IMEs stop sending frames without delivering an end callback.
                        root.postDelayed(settleIme, animation.durationMillis + 64L)
                    }
                    return bounds
                }

                override fun onProgress(
                    insets: WindowInsetsCompat,
                    runningAnimations: MutableList<WindowInsetsAnimationCompat>,
                ): WindowInsetsCompat {
                    if (runningAnimations.any { it === imeAnimation }) apply()
                    return insets
                }

                override fun onEnd(animation: WindowInsetsAnimationCompat) {
                    if (animation === imeAnimation) finishImeMotion()
                }
            }
        )
        ViewCompat.requestApplyInsets(root)
    }

    fun show() {
        if (released) return
        animate(1f, ENTER_MS, enterInterpolator, null)
    }

    fun hide(onEnd: () -> Unit) {
        if (released) {
            onEnd()
            return
        }
        WindowCompat.getInsetsController(activity.window, web).hide(imeType)
        animate(0f, EXIT_MS, exitInterpolator, onEnd)
    }

    fun release() {
        released = true
        animator?.cancel()
        root.removeCallbacks(settleIme)
        ViewCompat.setWindowInsetsAnimationCallback(root, null)
        root.background = null
    }

    private fun finishImeMotion() {
        root.removeCallbacks(settleIme)
        imeAnimation = null
        apply()
    }

    private fun animate(
        target: Float,
        duration: Long,
        interpolator: Interpolator,
        onEnd: (() -> Unit)?,
    ) {
        animator?.cancel()
        animator = ValueAnimator.ofFloat(visibility, target).apply {
            this.duration = duration
            this.interpolator = interpolator
            addUpdateListener {
                visibility = it.animatedValue as Float
                apply()
            }
            addListener(
                onEnd = { animator = null; onEnd?.invoke() },
                onCancel = { animator = null },
            )
            start()
        }
    }

    private fun apply() {
        val p = visibility.coerceIn(0f, 1f)
        web.alpha = p
        scrim.alpha = (p * SCRIM_MAX * 255).toInt()
    }

    private companion object {
        const val ENTER_MS = 440L
        const val EXIT_MS = 240L
        const val SCRIM_COLOR = 0xFF000000.toInt()
        const val SCRIM_MAX = 0.45f
    }
}
