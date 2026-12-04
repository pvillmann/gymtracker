package io.github.pvillmann.gymtracker

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ExerciseSegment
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.MealType
import androidx.health.connect.client.records.NutritionRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.Device
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Energy
import androidx.health.connect.client.units.Mass
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import kotlin.reflect.KClass

/** Schreibt nach Health Connect. Feste clientRecordId → Wiederholen überschreibt statt zu verdoppeln. */
class HealthWriter(context: Context) {
    private val client = HealthConnectClient.getOrCreate(context)

    suspend fun hasPermissions(): Boolean =
        client.permissionController.getGrantedPermissions().containsAll(PERMISSIONS)

    suspend fun apply(plan: SyncPlan) {
        for ((kind, ids) in plan.delete) {
            client.deleteRecords(recordType(kind), recordIdsList = emptyList(), clientRecordIdsList = ids)
        }
        val records = Records.weights(plan.data.weights) + Records.meals(plan.data.meals) + Records.workouts(plan.data.workouts)
        records.chunked(100).forEach { client.insertRecords(it) }
    }

    private fun recordType(kind: Kind): KClass<out Record> = when (kind) {
        Kind.WEIGHT -> WeightRecord::class
        Kind.MEAL -> NutritionRecord::class
        Kind.WORKOUT -> ExerciseSessionRecord::class
    }

    companion object {
        val PERMISSIONS = setOf(
            HealthPermission.getWritePermission(WeightRecord::class),
            HealthPermission.getWritePermission(NutritionRecord::class),
            HealthPermission.getWritePermission(ExerciseSessionRecord::class),
        )

        fun available(context: Context): Int = HealthConnectClient.getSdkStatus(context)
    }
}

/**
 * Einträge → Health-Connect-Datensätze. Ohne Client, damit die Tests prüfen
 * können, dass Health Connect sie annimmt (die Datensätze prüfen sich beim
 * Erzeugen selbst, z. B. ob ein Segment-Typ zu Krafttraining passt).
 */
object Records {
    private fun offset(time: Instant): ZoneOffset = ZoneId.systemDefault().rules.getOffset(time)

    fun weights(entries: List<WeightEntry>): List<Record> = entries.map { entry ->
        val time = Instant.ofEpochSecond(entry.time)
        WeightRecord(
            time = time,
            zoneOffset = offset(time),
            weight = Mass.kilograms(entry.kg),
            // Gemessen von der Waage über GymTracker, nicht von Hand eingetippt.
            metadata = Metadata.autoRecorded(
                device = Device(type = Device.TYPE_SCALE),
                clientRecordId = entry.id,
                clientRecordVersion = entry.version,
            ),
        )
    }

    fun meals(entries: List<MealEntry>): List<Record> = entries.map { entry ->
        val start = Instant.ofEpochSecond(entry.time)
        // Health Connect verlangt ein Ende nach dem Anfang – eine Minute.
        val end = start.plusSeconds(60)
        NutritionRecord(
            startTime = start,
            startZoneOffset = offset(start),
            endTime = end,
            endZoneOffset = offset(end),
            name = entry.name.take(100),
            mealType = MealType.MEAL_TYPE_UNKNOWN,
            energy = Energy.kilocalories(entry.kcal),
            protein = entry.proteinG?.let(Mass::grams),
            totalCarbohydrate = entry.carbsG?.let(Mass::grams),
            totalFat = entry.fatG?.let(Mass::grams),
            metadata = Metadata.manualEntry(clientRecordId = entry.id, clientRecordVersion = entry.version),
        )
    }

    fun workouts(entries: List<WorkoutEntry>): List<Record> = entries.map { entry ->
        val start = Instant.ofEpochSecond(entry.time)
        val end = Instant.ofEpochSecond(entry.end)
        ExerciseSessionRecord(
            startTime = start,
            startZoneOffset = offset(start),
            endTime = end,
            endZoneOffset = offset(end),
            exerciseType = ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING,
            title = entry.title.take(100),
            segments = entry.segments.map {
                ExerciseSegment(
                    startTime = Instant.ofEpochSecond(it.start),
                    endTime = Instant.ofEpochSecond(it.end),
                    segmentType = segmentType(it.type),
                    repetitions = it.reps,
                )
            },
            // Im Training Satz für Satz in GymTracker mitgeschrieben.
            metadata = Metadata.activelyRecorded(
                device = Device(type = Device.TYPE_PHONE),
                clientRecordId = entry.id,
                clientRecordVersion = entry.version,
            ),
        )
    }

    /** Schlüssel vom Server (lib/health-connect.ts) → Konstante; Unbekanntes allgemein. */
    fun segmentType(key: String): Int = SEGMENT_TYPES[key] ?: ExerciseSegment.EXERCISE_SEGMENT_TYPE_WEIGHTLIFTING

    val SEGMENT_TYPES: Map<String, Int> = mapOf(
        "ARM_CURL" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_ARM_CURL,
        "BACK_EXTENSION" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_BACK_EXTENSION,
        "BARBELL_SHOULDER_PRESS" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_BARBELL_SHOULDER_PRESS,
        "BENCH_PRESS" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_BENCH_PRESS,
        "BENCH_SIT_UP" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_BENCH_SIT_UP,
        "DEADLIFT" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_DEADLIFT,
        "DUMBBELL_LATERAL_RAISE" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_DUMBBELL_LATERAL_RAISE,
        "DUMBBELL_ROW" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_DUMBBELL_ROW,
        "LAT_PULL_DOWN" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_LAT_PULL_DOWN,
        "LATERAL_RAISE" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_LATERAL_RAISE,
        "LEG_CURL" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_LEG_CURL,
        "LEG_EXTENSION" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_LEG_EXTENSION,
        "LEG_PRESS" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_LEG_PRESS,
        "LEG_RAISE" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_LEG_RAISE,
        "SHOULDER_PRESS" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_SHOULDER_PRESS,
        "SQUAT" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_SQUAT,
        "WEIGHTLIFTING" to ExerciseSegment.EXERCISE_SEGMENT_TYPE_WEIGHTLIFTING,
    )
}
