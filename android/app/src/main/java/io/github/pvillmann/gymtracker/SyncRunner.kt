package io.github.pvillmann.gymtracker

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import java.text.DateFormat
import java.util.Date

/** Ein Abgleich – vom Knopf und vom Hintergrund-Job genutzt. */
object SyncRunner {
    sealed class Outcome(val message: String) {
        class Done(message: String) : Outcome(message)
        class Retry(message: String) : Outcome(message)
        class Failed(message: String) : Outcome(message)
    }

    suspend fun run(context: Context): Outcome {
        val prefs = Prefs(context)
        val outcome = try {
            when {
                !prefs.configured -> Outcome.Failed("Erst Adresse und Schlüssel eintragen.")
                HealthWriter.available(context) != HealthConnectClient.SDK_AVAILABLE ->
                    Outcome.Failed("Health Connect ist nicht verfügbar oder muss aktualisiert werden.")
                else -> {
                    val writer = HealthWriter(context)
                    if (!writer.hasPermissions()) {
                        Outcome.Failed("Berechtigung für Health Connect fehlt.")
                    } else {
                        val data = parseSync(fetchSync(prefs.server, prefs.token))
                        val plan = planSync(data, prefs.written)
                        writer.apply(plan)
                        prefs.written = plan.written
                        Outcome.Done("${plan.upsert.size} Gewichte abgeglichen, ${plan.delete.size} entfernt")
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
}
