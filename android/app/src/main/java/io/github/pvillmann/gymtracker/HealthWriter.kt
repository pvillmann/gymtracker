package io.github.pvillmann.gymtracker

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.Device
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Mass
import java.time.Instant
import java.time.ZoneId

/** Schreibt nach Health Connect. Feste clientRecordId → Wiederholen überschreibt statt zu verdoppeln. */
class HealthWriter(context: Context) {
    private val client = HealthConnectClient.getOrCreate(context)

    suspend fun hasPermissions(): Boolean =
        client.permissionController.getGrantedPermissions().containsAll(PERMISSIONS)

    suspend fun apply(plan: SyncPlan) {
        if (plan.delete.isNotEmpty()) {
            client.deleteRecords(WeightRecord::class, recordIdsList = emptyList(), clientRecordIdsList = plan.delete)
        }
        plan.upsert.chunked(100).forEach { chunk ->
            client.insertRecords(chunk.map(::weightRecord))
        }
    }

    private fun weightRecord(entry: WeightEntry): WeightRecord {
        val time = Instant.ofEpochSecond(entry.time)
        return WeightRecord(
            time = time,
            zoneOffset = ZoneId.systemDefault().rules.getOffset(time),
            weight = Mass.kilograms(entry.kg),
            // Gemessen von der Waage über GymTracker, nicht von Hand eingetippt.
            metadata = Metadata.autoRecorded(
                device = Device(type = Device.TYPE_SCALE),
                clientRecordId = entry.id,
                clientRecordVersion = entry.version,
            ),
        )
    }

    companion object {
        val PERMISSIONS = setOf(HealthPermission.getWritePermission(WeightRecord::class))

        fun available(context: Context): Int = HealthConnectClient.getSdkStatus(context)
    }
}
