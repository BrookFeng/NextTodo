package cn.juniexd.nexttodo

import android.app.ActivityManager
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.webkit.WebView
import cn.juniexd.nexttodo.reminders.Reminders
import java.io.File
import java.io.IOException
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.Locale
import java.util.concurrent.Executors

/** The app's log (docs/android.md#运行日志), in a file besides logcat, for a user to send along when something went wrong: logcat is
 * out of their reach, and the system keeps little of it. It tells what the phone is and what went on, but never what the user
 * wrote nor who they are: it has words of the app's own, numbers and the system's names and versions; of a failure its kind and
 * where, not its message, which may have a title or an address in it. Local mode's server writes one beside it (`crates/android`). */
object RunLog {
    private lateinit var dir: File

    /** The lines, written in turn, off the main thread. */
    private val writer = Executors.newSingleThreadExecutor()

    /** The file goes aside at this, in place of the one before, as the computer's does (crates/server/src/log_file.rs). */
    private const val MAX = 2L shl 20

    /** Whose lines there are: the app's, and local mode's server's. */
    private val OF = listOf("nexttodo", "server")

    /** Opens the log as the process starts, and says why the last ones ended. */
    fun open(context: Context) {
        dir = dir(context).apply { mkdirs() }
        val said = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, e ->
            // Now: the process ends with it.
            write(Instant.now(), "crashed on ${thread.name}: ${where(e)}")
            said?.uncaughtException(thread, e)
        }
        say("process started")
        writer.execute { (about(context) + ends(context)).forEach { write(Instant.now(), it) } }
    }

    fun dir(context: Context) = File(context.filesDir, "log")

    fun say(text: String) {
        Log.i(NextTodoApp.TAG, text)
        val at = Instant.now()
        writer.execute { write(at, text) }
    }

    /** `what` failed with `e`, which logcat has whole. */
    fun failed(what: String, e: Throwable) {
        Log.w(NextTodoApp.TAG, what, e)
        val at = Instant.now()
        writer.execute { write(at, "$what: ${where(e)}") }
    }

    /** The kinds of `e` and of what caused it, and where in the app, innermost first. */
    private fun where(e: Throwable) = generateSequence(e) { it.cause }.take(4).joinToString(" < ") { c ->
        val name = c.javaClass.name + if (c is HttpError) " ${c.status}" else ""
        val frames = c.stackTrace.filter { it.className.startsWith("cn.juniexd") }.ifEmpty { c.stackTrace.toList() }
        (listOf(name) + frames.take(4).map { "${it.fileName}:${it.lineNumber}" }).joinToString(" ")
    }

    @Synchronized
    private fun write(at: Instant, text: String) {
        val file = File(dir, "${OF[0]}.log")
        try {
            if (file.length() > MAX) file.renameTo(File(dir, "${OF[0]}.1.log"))
            file.appendText("${at.truncatedTo(ChronoUnit.MILLIS)} $text\n")
        } catch (_: IOException) {
            // The storage full, say: no reason for the app to fail.
        }
    }

    /** What the phone is, and what it lets the app do, as of now. */
    private fun about(context: Context): List<String> {
        val power = context.getSystemService(PowerManager::class.java)
        val notifications = context.getSystemService(NotificationManager::class.java)
        val webView = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WebView.getCurrentWebViewPackage()?.let { "${it.packageName} ${it.versionName}" } else null
        return listOf(
            "NextTodo ${BuildConfig.VERSION_NAME}, native ${BuildConfig.NATIVE}, ${if (BuildConfig.DEBUG) "debug" else "release"}, ${mode(context)}",
            "${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE} (${Build.VERSION.SDK_INT}), ${Build.DISPLAY}, ${Build.SUPPORTED_ABIS.first()}, WebView $webView, ${Locale.getDefault().toLanguageTag()}, ${ZoneId.systemDefault()}",
            "allowed: notifications ${notifications.areNotificationsEnabled()}, exact alarms ${Reminders.exact(context)}, over other apps ${Settings.canDrawOverlays(context)}, " +
                "unrestricted battery ${power.isIgnoringBatteryOptimizations(context.packageName)}; " +
                "reminder card ${Reminders.cardOn(context)}, as alarm clocks ${Reminders.alarmClockOn(context)}, by the calendar ${Reminders.calendarOn(context)}, calendars ${OwnCalendar.allowed(context)}, power saving ${power.isPowerSaveMode}, interruptions ${notifications.currentInterruptionFilter}",
        )
    }

    private fun mode(context: Context) = if (Local.on(context)) "local mode" else if (Server.token(context) != null) "signed in to a server" else "signed out"

    /** Why the app's processes since the last time ended, as the system has it: an error, the memory, the user. */
    private fun ends(context: Context): List<String> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return emptyList()
        val prefs = context.getSharedPreferences("run_log", Context.MODE_PRIVATE)
        val seen = prefs.getLong("ends", 0)
        val ends = context.getSystemService(ActivityManager::class.java).getHistoricalProcessExitReasons(null, 0, 5).filter { it.timestamp > seen }
        ends.maxOfOrNull { it.timestamp }?.let { prefs.edit().putLong("ends", it).apply() }
        return ends.sortedBy { it.timestamp }.map { "ended at ${Instant.ofEpochMilli(it.timestamp)}: ${REASONS.getOrElse(it.reason) { "other" }}, status ${it.status}, importance ${it.importance}" }
    }

    /** `ApplicationExitInfo`'s reasons, by number. */
    private val REASONS = listOf(
        "unknown", "exited itself", "signaled", "low memory", "crashed", "crashed in native code", "not responding", "failed to start", "a permission changed", "too much of a resource",
        "the user's request", "the user stopped", "what it depends on died", "other", "frozen", "the package changed", "updated",
    )

    /** All of it in one file, written anew each time, what the phone is now first: to share. */
    fun gather(context: Context): File {
        val to = File(context.cacheDir, "log/nexttodo-log.txt").apply { parentFile!!.mkdirs() }
        // What was said till now, first.
        writer.submit {
            to.outputStream().use { out ->
                out.write((listOf("shared at ${Instant.now()}") + about(context)).joinToString("\n", postfix = "\n").toByteArray())
                for (of in OF) for (name in listOf("$of.1.log", "$of.log")) {
                    val file = File(dir, name).takeIf { it.exists() } ?: continue
                    out.write("\n== $name\n".toByteArray())
                    file.inputStream().use { it.copyTo(out) }
                }
            }
        }.get()
        return to
    }
}
