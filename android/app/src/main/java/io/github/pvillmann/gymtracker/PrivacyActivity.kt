package io.github.pvillmann.gymtracker

import android.os.Bundle
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity

/**
 * Pflicht für Health Connect: Erklärung, wofür die App die Berechtigungen
 * nutzt. Health Connect öffnet diese Seite über „Datenschutzerklärung“.
 */
class PrivacyActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (20 * resources.displayMetrics.density).toInt()
        setContentView(ScrollView(this).apply {
            addView(TextView(this@PrivacyActivity).apply {
                setPadding(pad, pad * 2, pad, pad)
                textSize = 15f
                text = """
                    Datenschutz – GymTracker

                    Die App liest bei deiner eigenen GymTracker-Instanz, was du dort erfasst hast, und schreibt es nach Health Connect auf diesem Gerät: die Messungen deiner Waage, deine Mahlzeiten (Kalorien und Nährwerte) und deine Trainings (Dauer, Übungen, Wiederholungen).

                    Sie liest keine Daten aus Health Connect und schickt nichts an Dritte. Verbindungen gehen nur zu der Adresse, die du eingetragen hast.

                    Adresse und Schlüssel liegen im privaten Speicher der App. Der Schlüssel kann nur abrufen, was abgeglichen wird, und lässt sich in GymTracker jederzeit widerrufen.

                    Einträge, die du in GymTracker löschst, entfernt die App beim nächsten Abgleich auch aus Health Connect.
                """.trimIndent()
            })
        })
    }
}
