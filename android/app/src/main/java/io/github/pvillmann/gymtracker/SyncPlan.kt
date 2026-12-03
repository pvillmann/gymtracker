package io.github.pvillmann.gymtracker

import org.json.JSONObject

/**
 * Reine Abgleich-Logik ohne Android – getestet in SyncPlanTest.
 *
 * Der Server liefert für einen Zeitraum vollständig, was in Health Connect
 * stehen soll. Was die App in diesem Zeitraum früher geschrieben hat und
 * jetzt fehlt, wurde in GymTracker gelöscht und fliegt auch dort raus.
 */

/** Höchste Version des Antwortformats, die diese App versteht. */
const val SUPPORTED_FORMAT = 1

data class WeightEntry(val id: String, val time: Long, val kg: Double, val version: Long)

data class SyncData(val format: Int, val from: Long, val to: Long, val weights: List<WeightEntry>)

class SyncFormatException(message: String) : Exception(message)

fun parseSync(body: String): SyncData {
    val json = JSONObject(body)
    val format = json.getInt("format")
    if (format > SUPPORTED_FORMAT) {
        throw SyncFormatException("Der Server ist neuer als die App – bitte die App aktualisieren.")
    }
    val window = json.getJSONObject("window")
    val list = json.optJSONArray("weights")
    val weights = (0 until (list?.length() ?: 0)).map { i ->
        val item = list!!.getJSONObject(i)
        WeightEntry(
            id = item.getString("id"),
            time = item.getLong("time"),
            kg = item.getDouble("kg"),
            version = item.getLong("version"),
        )
    }
    return SyncData(format, window.getLong("from"), window.getLong("to"), weights)
}

/**
 * @param upsert schreiben oder aktualisieren (feste ID, also nie doppelt)
 * @param delete IDs, die in Health Connect entfernt werden
 * @param written was die App danach als „von mir geschrieben“ kennt (ID → Zeitpunkt)
 */
data class SyncPlan(val upsert: List<WeightEntry>, val delete: List<String>, val written: Map<String, Long>)

/** Wie lange sich die App an geschriebene Einträge erinnert (180 Tage). */
const val REMEMBER_SECONDS = 180L * 86_400

fun planSync(data: SyncData, written: Map<String, Long>): SyncPlan {
    val current = data.weights.associate { it.id to it.time }
    // Nur innerhalb des Zeitraums ist sicher, dass ein Fehlen „gelöscht“ heißt.
    val delete = written.filter { (id, time) -> time in data.from..data.to && id !in current }.keys.sorted()
    val remembered = (written - delete.toSet() + current).filterValues { it >= data.to - REMEMBER_SECONDS }
    return SyncPlan(upsert = data.weights, delete = delete, written = remembered)
}
