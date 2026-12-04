package io.github.pvillmann.gymtracker

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch

/**
 * Phase 1 (#80): Einrichtung des Abgleichs. In Phase 3 öffnet die App
 * stattdessen GymTracker selbst (Trusted Web Activity), diese Seite wird
 * dann über einen eigenen Eintrag erreichbar.
 */
class MainActivity : ComponentActivity() {
    private lateinit var prefs: Prefs
    private lateinit var status: TextView
    private lateinit var permission: Button

    private val requestPermissions =
        registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { refresh() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        val pad = (20 * resources.displayMetrics.density).toInt()

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad * 2, pad, pad)
        }
        fun text(value: String, size: Float = 15f) = TextView(this).apply {
            this.text = value
            textSize = size
            setPadding(0, pad / 2, 0, pad / 4)
        }

        column.addView(text("GymTracker", 24f))
        column.addView(text("Schreibt Waagen-Messungen, Mahlzeiten und Trainings aus GymTracker nach Health Connect und holt Schlaf, Ruhepuls, HRV, Schritte und Trainings anderer Apps für die Trainingsplanung zurück."))

        column.addView(text("Adresse deiner GymTracker-Instanz"))
        val server = EditText(this).apply {
            hint = "https://gym.example.de"
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            setText(prefs.server)
        }
        column.addView(server, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))

        column.addView(text("App-Schlüssel (Einstellungen → Android-App)"))
        val token = EditText(this).apply {
            hint = "gyms_…"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setText(prefs.token)
        }
        column.addView(token, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))

        column.addView(Button(this).apply {
            text = "Speichern"
            setOnClickListener {
                prefs.server = server.text.toString()
                prefs.token = token.text.toString()
                if (prefs.configured) SyncWorker.schedule(this@MainActivity)
                refresh()
            }
        })

        permission = Button(this).apply {
            text = "Health-Connect-Berechtigung erteilen"
            setOnClickListener { requestHealthPermissions() }
        }
        column.addView(permission)

        column.addView(Button(this).apply {
            text = "Jetzt abgleichen"
            setOnClickListener {
                status.text = "Gleiche ab …"
                lifecycleScope.launch {
                    SyncRunner.run(this@MainActivity)
                    refresh()
                }
            }
        })

        status = text("", 14f)
        column.addView(status)
        column.addView(text("Im Hintergrund gleicht die App alle 6 Stunden ab, sobald Netz da ist.", 13f))

        setContentView(ScrollView(this).apply { addView(column) })
        refresh()
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    private fun requestHealthPermissions() {
        when (HealthWriter.available(this)) {
            HealthConnectClient.SDK_AVAILABLE -> requestPermissions.launch(
                HealthWriter.PERMISSIONS + HealthReader.READ_PERMISSIONS + HealthReader.backgroundPermission(this),
            )
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> startActivity(
                Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata")),
            )
            else -> status.text = "Health Connect ist auf diesem Gerät nicht verfügbar."
        }
    }

    private fun refresh() {
        status.text = prefs.lastStatus
        if (HealthWriter.available(this) != HealthConnectClient.SDK_AVAILABLE) return
        lifecycleScope.launch {
            val write = HealthWriter(this@MainActivity).hasPermissions()
            val read = HealthReader(this@MainActivity).granted().intersect(HealthReader.READ_PERMISSIONS).size
            permission.text = when {
                !write -> "Health-Connect-Berechtigung erteilen"
                read < HealthReader.READ_PERMISSIONS.size -> "Schreiben erlaubt ✓ · Lesen $read/${HealthReader.READ_PERMISSIONS.size} – ergänzen"
                else -> "Health Connect: alles erlaubt ✓"
            }
        }
    }
}
