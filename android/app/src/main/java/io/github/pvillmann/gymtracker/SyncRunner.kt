package io.github.pvillmann.gymtracker

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Date

/**
 * Ein Abgleich – vom Knopf und vom Hintergrund-Job genutzt. Der Knopf ruft
 * auf dem UI-Thread auf; Netzabrufe laufen deshalb hier selbst auf IO,
 * sonst bricht Android mit NetworkOnMainThreadException ab (#81).
 *
 * Zwei Richtungen: schreiben (GymTracker → Health Connect) und lesen
 * (Health Connect → GymTracker). Lesen ist freiwillig und scheitert nie
 * am Schreiben vorbei.
 */
object SyncRunner {
    sealed class Outcome(val message: String) {
        class Done(message: String) : Outcome(message)
        class Retry(message: String) : Outcome(message)
        class Failed(message: String) : Outcome(message)
    }

    suspend fun run(context: Context, background: Boolean = false): Outcome {
        val prefs = Prefs(context)
        val outcome = try {
            when {
                !prefs.configured -> Outcome.Failed("Erst Adresse und Schlüssel eintragen.")
                HealthWriter.available(context) != HealthConnectClient.SDK_AVAILABLE ->
                    Outcome.Failed("Health Connect ist nicht verfügbar oder muss aktualisiert werden.")
                else -> {
                    val writer = HealthWriter(context)
                    if (!writer.hasPermissions()) {
                        Outcome.Failed("Berechtigung für Health Connect fehlt – bitte erteilen.")
                    } else {
                        val body = withContext(Dispatchers.IO) { fetchSync(prefs.server, prefs.token) }
                        val data = parseSync(body)
                        val plan = planSync(data, prefs.written)
                        writer.apply(plan)
                        prefs.written = plan.written
                        val wrote = "Geschrieben: ${data.weights.size} Gewichte, ${data.meals.size} Mahlzeiten, " +
                            "${data.workouts.size} Trainings" + if (plan.deleteCount > 0) ", ${plan.deleteCount} entfernt" else ""
                        Outcome.Done("$wrote. ${readBack(context, prefs, background)}")
                    }
                }
            }
        } catch (error: ApiException) {
            if (error.retry) Outcome.Retry(error.message ?: "Fehler") else Outcome.Failed(error.message ?: "Fehler")
        } catch (error: SyncFormatException) {
            Outcome.Failed(error.message ?: "Fehler")
        } catch (error: Exception) {
            Outcome.Failed("Fehler: ${error.message ?: error.javaClass.simpleName}")
        }
        val stamp = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date())
        prefs.lastStatus = "$stamp: ${outcome.message}"
        return outcome
    }

    /** Liest Erholung und fremde Trainings und schickt sie hoch; gibt eine Statuszeile zurück. */
    private suspend fun readBack(context: Context, prefs: Prefs, background: Boolean): String {
        val reader = HealthReader(context)
        if (reader.granted().intersect(HealthReader.READ_PERMISSIONS).isEmpty()) {
            return "Lesen: keine Berechtigung."
        }
        return try {
            val days = 30L
            val now = System.currentTimeMillis() / 1000
            val (metrics, workouts) = reader.read(days)
            val body = readPayload(
                // Der Zeitraum gilt für die Trainings-Liste. Ohne Recht auf Trainings ein leerer
                // Zeitraum – sonst würde der Server die bisher gelesenen als gelöscht werten.
                from = if (workouts == null) now else now - days * 86_400,
                to = now,
                metrics = metrics,
                workouts = workouts ?: emptyList(),
            )
            withContext(Dispatchers.IO) { postSync(prefs.server, prefs.token, body) }
            "Gelesen: ${metrics.size} Werte, ${workouts?.size ?: 0} andere Trainings."
        } catch (error: SecurityException) {
            if (background) "Lesen im Hintergrund nicht erlaubt – beim Öffnen der App wird gelesen." else "Lesen nicht erlaubt: ${error.message}"
        } catch (error: ApiException) {
            "Lesen: ${error.message}"
        }
    }
}
