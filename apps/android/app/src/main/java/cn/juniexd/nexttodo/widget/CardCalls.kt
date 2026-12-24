package cn.juniexd.nexttodo.widget

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import androidx.work.CoroutineWorker
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import cn.juniexd.nexttodo.BackPage
import cn.juniexd.nexttodo.NextTodoPlugin
import cn.juniexd.nexttodo.RunLog
import com.getcapacitor.JSObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** What plugins' cards on the home screen want of the page (docs/android/widgets.md#卡片上的按钮): their plugins' backgrounds to do
 * as a button tapped says or to bring the cards up to date, or what the cards are drawn with. Each goes to the app's page or,
 * that not there, to the one with no window. On the main thread, but for what others call. */
internal object CardCalls {
    /** Those under way, each by the number the page knows it by: over once the page says so. */
    private val going = ConcurrentHashMap<Int, CompletableDeferred<Unit>>()
    private val last = AtomicInteger()

    /** The button each widget shows as busy, by its id. */
    private val busy = ConcurrentHashMap<Int, String>()

    /** How long a tap may take before its button shows it. */
    private const val SOON_MS = 350L

    /** How long one is waited for, less than the system lets a broadcast take. */
    private const val MOST_MS = 9_000L

    fun busy(widget: Int): String? = busy[widget]

    /** Whether any is under way. */
    val waiting get() = going.isNotEmpty()

    /** The cards the widgets show have changed: none waits any longer. */
    fun answered() = busy.clear()

    /** Call `id` is done with. */
    fun done(id: Int) = going.remove(id)?.complete(Unit)

    /** What tapping button `action` of `plugin`'s card `card` on `widget` sends. */
    fun intent(context: Context, widget: Int, plugin: String, card: String, action: String): PendingIntent {
        // The address tells one button's from another's, which would otherwise be one `PendingIntent`.
        val at = Uri.Builder().scheme("nexttodo").authority("tap").appendPath("$widget").appendPath(plugin).appendPath(card).appendPath(action).build()
        val intent = Intent(context, CardTapReceiver::class.java).setData(at).addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
    }

    suspend fun tap(context: Context, widget: Int, plugin: String, card: String, action: String) {
        val turning = CoroutineScope(Dispatchers.Main).launch {
            delay(SOON_MS)
            busy[widget] = action
            redraw(context, Kind.CARD)
        }
        call(context, heard(plugin, "card.action", JSObject().put("card", card).put("action", action)))
        turning.cancel()
        if (busy.remove(widget, action)) redraw(context, Kind.CARD)
    }

    /** Has those of `plugins` with cards on the home screen bring them up to date. */
    suspend fun refresh(context: Context, plugins: Collection<String>) = withContext(Dispatchers.Main) {
        for (plugin in Cards.acting(context).intersect(plugins.toSet())) call(context, heard(plugin, "card.refresh"))
    }

    /** Has the page hand the widgets what they show and what they draw it with. */
    suspend fun handOver(context: Context) = withContext(Dispatchers.Main) { call(context, JSObject()) }

    /** That `plugin`'s background is to hear `event`, an event of the plugins' interface. */
    private fun heard(plugin: String, event: String, value: JSObject? = null) = JSObject().put("plugin", plugin).put("event", event).put("value", value)

    /** Asks the page for `call` and waits till that is done. */
    private suspend fun call(context: Context, call: JSObject) {
        val start = SystemClock.elapsedRealtime()
        val id = last.incrementAndGet()
        val done = CompletableDeferred<Unit>()
        going[id] = done
        call.put("id", id)
        // The one with no window, while it is there: it has the backgrounds till it goes.
        val there = !BackPage.there && NextTodoPlugin.cardCall(call)
        if (!there) BackPage.call(context, call)
        val over = try {
            withTimeoutOrNull(MOST_MS) { done.await() } != null
        } finally {
            // Also with the work it was asked for by stopped.
            going.remove(id)
            if (!waiting) BackPage.rest()
        }
        RunLog.say("${call.getString("event") ?: "cards handed over"}, in ${if (there) "the app's page" else "the page with no window"}: ${if (over) "done" else "not done"} in ${SystemClock.elapsedRealtime() - start} ms")
    }
}

/** A button of a plugin's card tapped. */
class CardTapReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val (widget, plugin, card, action) = intent.data!!.pathSegments
        val pending = goAsync()
        CoroutineScope(Dispatchers.Main).launch {
            try {
                CardCalls.tap(context.applicationContext, widget.toInt(), plugin, card, action)
            } finally {
                pending.finish()
            }
        }
    }
}

/** Has plugins whose notifications came due bring their cards on the home screen up to date: the end of what a card tells of,
 * say. By the system's work, for it to be done should the app be frozen or ended meanwhile. */
class CardRefreshWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        CardCalls.refresh(applicationContext, inputData.getStringArray(PLUGINS)!!.toList())
        return Result.success()
    }

    companion object {
        private const val PLUGINS = "plugins"

        fun enqueue(context: Context, plugins: Set<String>) {
            if (Cards.acting(context).none(plugins::contains)) return
            WorkManager.getInstance(context).enqueue(OneTimeWorkRequestBuilder<CardRefreshWorker>().setInputData(workDataOf(PLUGINS to plugins.toTypedArray())).build())
        }
    }
}
