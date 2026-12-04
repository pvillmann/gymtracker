package io.github.pvillmann.gymtracker

import org.json.JSONArray
import org.json.JSONObject

/**
 * Gegenrichtung (#80): was die App aus Health Connect liest und an
 * GymTracker schickt. Reine Logik ohne Android – getestet in ReadPlanTest.
 * Format siehe src/lib/health-connect.ts (parseReadPayload).
 */

/** Messarten wie auf dem Server (READ_METRICS in src/lib/health-connect.ts). */
object Metric {
    const val SLEEP = "sleep" // Stunden
    const val RESTING_HR = "resting_hr" // Schläge/min
    const val HRV_RMSSD = "hrv_rmssd" // ms
    const val STEPS = "steps" // je Tag
    const val ACTIVE_ENERGY = "active_energy" // kcal je Tag
    val ALL = setOf(SLEEP, RESTING_HR, HRV_RMSSD, STEPS, ACTIVE_ENERGY)
}

/** Ein Messwert für den Server; `metric` aus [Metric]. */
data class MetricPoint(val metric: String, val time: Long, val value: Double)

/** Training einer anderen App; `type` wie EXERCISE_TYPE_INT_TO_STRING_MAP, z. B. „running“. */
data class ForeignWorkout(val id: String, val start: Long, val end: Long, val type: String, val title: String?, val source: String?)

/** Eine Schlafphase; `asleep` = schlafend (nicht wach, nicht aus dem Bett). */
data class SleepStage(val start: Long, val end: Long, val asleep: Boolean)

/**
 * Geschlafene Stunden einer Nacht: mit Phasen die Summe der Schlafphasen,
 * ohne Phasen die ganze Dauer. Auf 2 Nachkommastellen.
 */
fun sleepHours(start: Long, end: Long, stages: List<SleepStage>): Double {
    val seconds = if (stages.isEmpty()) end - start else stages.filter { it.asleep }.sumOf { it.end - it.start }
    return Math.round(seconds.coerceAtLeast(0) / 36.0) / 100.0
}

/** JSON für POST /api/sync. `from`/`to`: Zeitraum, für den die Trainings-Liste vollständig ist. */
fun readPayload(from: Long, to: Long, metrics: List<MetricPoint>, workouts: List<ForeignWorkout>): String =
    JSONObject()
        .put("window", JSONObject().put("from", from).put("to", to))
        .put(
            "metrics",
            JSONArray(metrics.map { JSONObject().put("metric", it.metric).put("time", it.time).put("value", it.value) }),
        )
        .put(
            "workouts",
            JSONArray(
                workouts.map {
                    JSONObject()
                        .put("id", it.id)
                        .put("start", it.start)
                        .put("end", it.end)
                        .put("type", it.type)
                        .put("title", it.title ?: JSONObject.NULL)
                        .put("source", it.source ?: JSONObject.NULL)
                },
            ),
        )
        .toString()
