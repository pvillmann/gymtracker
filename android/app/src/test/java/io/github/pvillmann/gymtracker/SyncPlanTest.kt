package io.github.pvillmann.gymtracker

import org.junit.Assert.assertEquals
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
               "weights":[{"id":"gt-weight-1","time":${to - day},"kg":104.8,"version":1}]}""",
        )
        assertEquals(from, data.from)
        assertEquals(listOf(WeightEntry("gt-weight-1", to - day, 104.8, 1)), data.weights)
    }

    @Test
    fun `neueres Format verlangt ein Update der App`() {
        assertThrows(SyncFormatException::class.java) {
            parseSync("""{"format":2,"window":{"from":0,"to":1},"weights":[]}""")
        }
    }

    @Test
    fun `Gelöschtes im Zeitraum wird entfernt, Älteres bleibt unangetastet`() {
        val data = SyncData(1, from, to, listOf(WeightEntry("neu", to - day, 104.0, 1), WeightEntry("bleibt", to - 2 * day, 105.0, 1)))
        val written = mapOf(
            "bleibt" to to - 2 * day,
            "geloescht" to to - 3 * day,
            // Außerhalb des Zeitraums: Fehlen heißt hier nicht „gelöscht“.
            "alt" to from - day,
            // Älter als 180 Tage: wird vergessen, aber nicht gelöscht.
            "uralt" to to - 200 * day,
        )
        val plan = planSync(data, written)
        assertEquals(listOf("geloescht"), plan.delete)
        assertEquals(data.weights, plan.upsert)
        assertEquals(mapOf("bleibt" to to - 2 * day, "alt" to from - day, "neu" to to - day), plan.written)
    }

    @Test
    fun `leere Antwort löscht alles im Zeitraum`() {
        val plan = planSync(SyncData(1, from, to, emptyList()), mapOf("a" to to - day))
        assertEquals(listOf("a"), plan.delete)
        assertEquals(emptyMap<String, Long>(), plan.written)
    }
}
