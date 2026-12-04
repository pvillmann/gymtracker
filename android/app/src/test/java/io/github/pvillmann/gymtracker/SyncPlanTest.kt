package io.github.pvillmann.gymtracker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class SyncPlanTest {
    private val day = 86_400L
    private val to = 1_800_000_000L
    private val from = to - 30 * day

    @Test
    fun `Antwort des Servers wird gelesen`() {
        val data = parseSync(
            """{"format":1,"window":{"from":$from,"to":$to},
               "weights":[{"id":"gt-weight-1","time":${to - day},"kg":104.8,"version":1}],
               "meals":[{"id":"gt-meal-a","time":${to - day},"name":"Skyr","kcal":300,"proteinG":30,"carbsG":null,"fatG":2.5,"version":1}],
               "workouts":[{"id":"gt-workout-w","time":${to - 2 * day},"end":${to - 2 * day + 3600},"title":"Brust","version":$to,
                            "segments":[{"start":${to - 2 * day + 60},"end":${to - 2 * day + 100},"type":"BENCH_PRESS","reps":8}]}]}""",
        )
        assertEquals(from, data.from)
        assertEquals(listOf(WeightEntry("gt-weight-1", to - day, 104.8, 1)), data.weights)
        assertEquals(30.0, data.meals.single().proteinG)
        assertNull(data.meals.single().carbsG)
        assertEquals("BENCH_PRESS", data.workouts.single().segments.single().type)
    }

    @Test
    fun `alte Server-Antwort ohne Mahlzeiten und Trainings geht weiter`() {
        val data = parseSync("""{"format":1,"window":{"from":0,"to":1},"weights":[]}""")
        assertEquals(emptyList<MealEntry>(), data.meals)
        assertEquals(emptyList<WorkoutEntry>(), data.workouts)
    }

    @Test
    fun `neueres Format verlangt ein Update der App`() {
        assertThrows(SyncFormatException::class.java) {
            parseSync("""{"format":2,"window":{"from":0,"to":1},"weights":[]}""")
        }
    }

    @Test
    fun `Gelöschtes im Zeitraum wird je Art entfernt, Älteres bleibt unangetastet`() {
        val data = SyncData(
            1, from, to,
            weights = listOf(WeightEntry("gt-weight-neu", to - day, 104.0, 1)),
            meals = listOf(MealEntry("gt-meal-bleibt", to - 2 * day, "Skyr", 300.0, 30.0, null, null, 1)),
        )
        val written = mapOf(
            "gt-meal-bleibt" to to - 2 * day,
            "gt-meal-weg" to to - 3 * day,
            "gt-workout-weg" to to - 4 * day,
            // Außerhalb des Zeitraums: Fehlen heißt hier nicht „gelöscht“.
            "gt-weight-alt" to from - day,
            // Älter als 180 Tage: wird vergessen, aber nicht gelöscht.
            "gt-weight-uralt" to to - 200 * day,
        )
        val plan = planSync(data, written)
        assertEquals(mapOf(Kind.MEAL to listOf("gt-meal-weg"), Kind.WORKOUT to listOf("gt-workout-weg")), plan.delete)
        assertEquals(2, plan.deleteCount)
        assertEquals(
            mapOf("gt-meal-bleibt" to to - 2 * day, "gt-weight-alt" to from - day, "gt-weight-neu" to to - day),
            plan.written,
        )
    }

    @Test
    fun `leere Antwort löscht alles im Zeitraum`() {
        val plan = planSync(SyncData(1, from, to, emptyList()), mapOf("gt-weight-a" to to - day))
        assertEquals(mapOf(Kind.WEIGHT to listOf("gt-weight-a")), plan.delete)
        assertEquals(emptyMap<String, Long>(), plan.written)
    }
}
