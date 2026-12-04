package io.github.pvillmann.gymtracker

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

class ApiException(message: String, val retry: Boolean) : Exception(message)

/** Holt GET /api/sync – ohne Bibliothek, HttpURLConnection reicht dafür. */
fun fetchSync(server: String, token: String, days: Int = 30): String {
    val connection = URL("$server/api/sync?days=$days").openConnection() as HttpURLConnection
    try {
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        connection.setRequestProperty("Authorization", "Bearer $token")
        connection.setRequestProperty("Accept", "application/json")
        val status = connection.responseCode
        return when (status) {
            200 -> connection.inputStream.bufferedReader().use { it.readText() }
            401 -> throw ApiException("Schlüssel ungültig – in GymTracker unter Einstellungen → Android-App neu erzeugen.", retry = false)
            404 -> throw ApiException("Server kennt /api/sync nicht – GymTracker aktualisieren.", retry = false)
            else -> throw ApiException("Server antwortet mit $status.", retry = status >= 500)
        }
    } catch (error: IOException) {
        throw ApiException("Server nicht erreichbar: ${error.message}", retry = true)
    } finally {
        connection.disconnect()
    }
}

/** Schickt Gelesenes an POST /api/sync. */
fun postSync(server: String, token: String, body: String): String {
    val connection = URL("$server/api/sync").openConnection() as HttpURLConnection
    try {
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.setRequestProperty("Authorization", "Bearer $token")
        connection.setRequestProperty("Content-Type", "application/json")
        connection.outputStream.use { it.write(body.toByteArray()) }
        val status = connection.responseCode
        return when (status) {
            200 -> connection.inputStream.bufferedReader().use { it.readText() }
            401 -> throw ApiException("Schlüssel ungültig – in GymTracker unter Einstellungen → Android-App neu erzeugen.", retry = false)
            400 -> throw ApiException(
                "Server lehnt die Daten ab: " + (connection.errorStream?.bufferedReader()?.use { it.readText() } ?: ""),
                retry = false,
            )
            404, 405 -> throw ApiException("Server kann noch keine Health-Connect-Daten annehmen – GymTracker aktualisieren.", retry = false)
            else -> throw ApiException("Server antwortet mit $status.", retry = status >= 500)
        }
    } catch (error: IOException) {
        throw ApiException("Server nicht erreichbar: ${error.message}", retry = true)
    } finally {
        connection.disconnect()
    }
}
