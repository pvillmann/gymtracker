package io.github.pvillmann.gymtracker

import androidx.health.connect.client.records.ExerciseSegment
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.NutritionRecord
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * Health-Connect-Datensätze prüfen sich beim Erzeugen selbst (Zeiten,
 * Segment-Typ passt zur Trainingsart …). Was hier ohne Ausnahme entsteht,
 * nimmt auch insertRecords an – sonst würde ein einziger falscher Typ den
 * ganzen Abgleich abbrechen.
 */
class RecordsTest {
    private val start = 1_800_000_000L

    @Test
    fun `jeder Segment-Typ passt zu Krafttraining`() {
        for ((key, _) in Records.SEGMENT_TYPES) {
            val workout = WorkoutEntry(
                id = "gt-workout-$key", time = start, end = start + 3600, title = key, version = 1,
                segments = listOf(SegmentEntry(start + 60, start + 100, key, 8)),
            )
            val record = Records.workouts(listOf(workout)).single() as ExerciseSessionRecord
            assertEquals(ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING, record.exerciseType)
            assertEquals(8, record.segments.single().repetitions)
        }
    }

    @Test
    fun `unbekannter Typ wird allgemeines Krafttraining`() {
        assertEquals(ExerciseSegment.EXERCISE_SEGMENT_TYPE_WEIGHTLIFTING, Records.segmentType("YOGA_FLOW"))
    }

    @Test
    fun `Server und App kennen dieselben Segment-Typen`() {
        // Vertrag mit src/lib/health-connect.ts (SegmentType) – Tests laufen in android/app.
        val source = File("../../src/lib/health-connect.ts").readText()
        val union = source.substringAfter("export type SegmentType =").substringBefore(";")
        val serverKeys = Regex("\"([A-Z_]+)\"").findAll(union).map { it.groupValues[1] }.toSet()
        assertEquals(serverKeys, Records.SEGMENT_TYPES.keys)
    }

    @Test
    fun `Mahlzeit mit Nährwerten, fehlende bleiben leer`() {
        val meal = MealEntry("gt-meal-a", start, "Skyr", 300.0, 30.0, null, 2.5, 1)
        val record = Records.meals(listOf(meal)).single() as NutritionRecord
        assertEquals(300.0, record.energy!!.inKilocalories, 0.001)
        assertEquals(30.0, record.protein!!.inGrams, 0.001)
        assertEquals(null, record.totalCarbohydrate)
        assertEquals("gt-meal-a", record.metadata.clientRecordId)
    }
}
