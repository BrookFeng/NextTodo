package cn.juniexd.nexttodo

import android.content.Context
import java.util.TimeZone

/** The time zone the app goes by outside its page: the one the account has fixed, as the page last said
 * (docs/design/dates.md#时区), or the phone's. */
object Zone {
    private const val ZONE = "zone"

    private fun prefs(context: Context) = context.getSharedPreferences("zone", Context.MODE_PRIVATE)

    /** Has every local time in this process be in it: the system starts a process in the phone's, and puts all of them
     * back in it as the phone changes its own. One this phone doesn't know is as none. */
    fun apply(context: Context) {
        val fixed = prefs(context).getString(ZONE, null)?.takeIf { it in TimeZone.getAvailableIDs() }
        TimeZone.setDefault(fixed?.let(TimeZone::getTimeZone))
    }

    /** Keeps `zone`, `null` for the phone's; whether it changed. */
    fun set(context: Context, zone: String?): Boolean {
        if (prefs(context).getString(ZONE, null) == zone) return false
        prefs(context).edit().putString(ZONE, zone).apply()
        apply(context)
        return true
    }
}
