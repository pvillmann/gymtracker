package io.github.pvillmann.gymtracker

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ReadPlanTest {
    @Test
    fun `Schlaf ohne Phasen ist die ganze Nacht`() {
        assertEquals(7.5, sleepHours(0, 27_000, emptyList()), 0.001)
    }

    @Test
    fun `Schlaf mit Phasen zählt nur die Schlafphasen`() {
        val stages = listOf(
            SleepStage(0, 1_800, asleep = false), // wach im Bett
            SleepStage(1_800, 23_400, asleep = true),
            SleepStage(23_400, 24_000, asleep = false), // kurz wach
            SleepStage(24_000, 27_000, asleep = true),
        )
        assertEquals(6.83, sleepHours(0, 27_000, stages), 0.001)
    }

    @Test
    fun `Nutzdaten haben das Format des Servers`() {
        val body = readPayload(
            from = 100, to = 200,
            metrics = listOf(MetricPoint(Metric.SLEEP, 150, 7.25)),
            workouts = listOf(ForeignWorkout("hc-1", 110, 170, "running", null, "com.example")),
        )
        val json = JSONObject(body)
        assertEquals(100, json.getJSONObject("window").getLong("from"))
        assertEquals("sleep", json.getJSONArray("metrics").getJSONObject(0).getString("metric"))
        val workout = json.getJSONArray("workouts").getJSONObject(0)
        assertEquals("running", workout.getString("type"))
        assertTrue(workout.isNull("title"))
    }

    @Test
    fun `App und Server kennen dieselben Messarten`() {
        // Vertrag mit READ_METRICS in src/lib/health-connect.ts – Tests laufen in android/app.
        val source = File("../../src/lib/health-connect.ts").readText()
        val list = source.substringAfter("export const READ_METRICS = [").substringBefore("]")
        val serverKeys = Regex("\"([a-z_]+)\"").findAll(list).map { it.groupValues[1] }.toSet()
        assertEquals(serverKeys, Metric.ALL)
    }

    @Test
    fun `jede gelesene Trainingsart hat auf dem Server eine deutsche Bezeichnung`() {
        val source = File("../../src/lib/health-connect.ts").readText()
        val labels = source.substringAfter("const WORKOUT_LABELS").substringBefore("};")
        val serverKeys = Regex("^\\s+([a-z_]+):", RegexOption.MULTILINE).findAll(labels).map { it.groupValues[1] }.toSet()
        val missing = HealthReader.WORKOUT_TYPES.values.toSet() + "other_workout" - serverKeys
        assertEquals(emptySet<String>(), missing)
    }
}
