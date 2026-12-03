package io.github.pvillmann.gymtracker

import android.content.Context
import org.json.JSONObject

/**
 * Einstellungen im privaten App-Speicher. Der Schlüssel kann nur lesen,
 * was die App abgleicht (/api/sync) – kein Zugriff auf das Konto.
 */
class Prefs(context: Context) {
    private val prefs = context.getSharedPreferences("gymtracker", Context.MODE_PRIVATE)

    var server: String
        get() = prefs.getString("server", "") ?: ""
        set(value) = prefs.edit().putString("server", value.trim().trimEnd('/')).apply()

    var token: String
        get() = prefs.getString("token", "") ?: ""
        set(value) = prefs.edit().putString("token", value.trim()).apply()

    val configured: Boolean get() = server.startsWith("http") && token.startsWith("gyms_")

    var lastStatus: String
        get() = prefs.getString("lastStatus", "Noch nicht abgeglichen.") ?: ""
        set(value) = prefs.edit().putString("lastStatus", value).apply()

    /** ID → Zeitpunkt der Einträge, die diese App nach Health Connect geschrieben hat. */
    var written: Map<String, Long>
        get() {
            val json = JSONObject(prefs.getString("written", "{}") ?: "{}")
            return json.keys().asSequence().associateWith { json.getLong(it) }
        }
        set(value) = prefs.edit().putString("written", JSONObject(value).toString()).apply()
}
