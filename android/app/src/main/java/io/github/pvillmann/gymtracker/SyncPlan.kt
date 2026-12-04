package io.github.pvillmann.gymtracker

import org.json.JSONArray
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

/** Alles, was die App schreibt, hat eine feste ID und einen Zeitpunkt. */
interface Entry {
    val id: String
    val time: Long
    val version: Long
}

data class WeightEntry(override val id: String, override val time: Long, val kg: Double, override val version: Long) : Entry

data class MealEntry(
    override val id: String,
    override val time: Long,
    val name: String,
    val kcal: Double,
    val proteinG: Double?,
    val carbsG: Double?,
    val fatG: Double?,
    override val version: Long,
) : Entry

data class SegmentEntry(val start: Long, val end: Long, val type: String, val reps: Int)

data class WorkoutEntry(
    override val id: String,
    override val time: Long,
    val end: Long,
    val title: String,
    val segments: List<SegmentEntry>,
    override val version: Long,
) : Entry

data class SyncData(
    val format: Int,
    val from: Long,
    val to: Long,
    val weights: List<WeightEntry>,
    val meals: List<MealEntry> = emptyList(),
    val workouts: List<WorkoutEntry> = emptyList(),
) {
    val all: List<Entry> get() = weights + meals + workouts
}

class SyncFormatException(message: String) : Exception(message)

private fun <T> JSONObject.list(key: String, read: (JSONObject) -> T): List<T> {
    val array: JSONArray = optJSONArray(key) ?: return emptyList()
    return (0 until array.length()).map { read(array.getJSONObject(it)) }
}

// Nicht „optDouble“ nennen: JSONObject hat eine gleichnamige Methode (NaN statt null), und die gewinnt.
private fun JSONObject.doubleOrNull(key: String): Double? = if (!has(key) || isNull(key)) null else getDouble(key)

fun parseSync(body: String): SyncData {
    val json = JSONObject(body)
    val format = json.getInt("format")
    if (format > SUPPORTED_FORMAT) {
        throw SyncFormatException("Der Server ist neuer als die App – bitte die App aktualisieren.")
    }
    val window = json.getJSONObject("window")
    return SyncData(
        format = format,
        from = window.getLong("from"),
        to = window.getLong("to"),
        weights = json.list("weights") {
            WeightEntry(it.getString("id"), it.getLong("time"), it.getDouble("kg"), it.getLong("version"))
        },
        meals = json.list("meals") {
            MealEntry(
                id = it.getString("id"),
                time = it.getLong("time"),
                name = it.getString("name"),
                kcal = it.getDouble("kcal"),
                proteinG = it.doubleOrNull("proteinG"),
                carbsG = it.doubleOrNull("carbsG"),
                fatG = it.doubleOrNull("fatG"),
                version = it.getLong("version"),
            )
        },
        workouts = json.list("workouts") { w ->
            WorkoutEntry(
                id = w.getString("id"),
                time = w.getLong("time"),
                end = w.getLong("end"),
                title = w.getString("title"),
                segments = w.list("segments") {
                    SegmentEntry(it.getLong("start"), it.getLong("end"), it.getString("type"), it.getInt("reps"))
                },
                version = w.getLong("version"),
            )
        },
    )
}

/** Art eines Eintrags aus der ID – bestimmt beim Löschen den Datensatztyp. */
enum class Kind(val prefix: String) {
    WEIGHT("gt-weight-"),
    MEAL("gt-meal-"),
    WORKOUT("gt-workout-");

    companion object {
        fun of(id: String): Kind? = entries.firstOrNull { id.startsWith(it.prefix) }
    }
}

/**
 * @param data was geschrieben oder aktualisiert wird (feste IDs, also nie doppelt)
 * @param delete IDs je Art, die in Health Connect entfernt werden
 * @param written was die App danach als „von mir geschrieben“ kennt (ID → Zeitpunkt)
 */
data class SyncPlan(val data: SyncData, val delete: Map<Kind, List<String>>, val written: Map<String, Long>) {
    val deleteCount: Int get() = delete.values.sumOf { it.size }
}

/** Wie lange sich die App an geschriebene Einträge erinnert (180 Tage). */
const val REMEMBER_SECONDS = 180L * 86_400

fun planSync(data: SyncData, written: Map<String, Long>): SyncPlan {
    val current = data.all.associate { it.id to it.time }
    // Nur innerhalb des Zeitraums ist sicher, dass ein Fehlen „gelöscht“ heißt.
    val gone = written.filter { (id, time) -> time in data.from..data.to && id !in current }.keys
    val delete = gone.groupBy { Kind.of(it) }.filterKeys { it != null }.mapKeys { it.key!! }.mapValues { it.value.sorted() }
    val remembered = (written - gone + current).filterValues { it >= data.to - REMEMBER_SECONDS }
    return SyncPlan(data = data, delete = delete, written = remembered)
}
