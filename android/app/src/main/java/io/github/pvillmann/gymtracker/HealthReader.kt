package io.github.pvillmann.gymtracker

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.Instant
import java.time.LocalDate
import java.time.Period
import java.time.ZoneId
import kotlin.reflect.KClass

/**
 * Liest aus Health Connect, was für die Trainingsplanung zählt: Schlaf,
 * Ruhepuls, HRV, Schritte, aktive Energie und Trainings anderer Apps.
 * Liest nur, wofür die Berechtigung erteilt ist.
 */
class HealthReader(private val context: Context) {
    private val client = HealthConnectClient.getOrCreate(context)

    suspend fun granted(): Set<String> = client.permissionController.getGrantedPermissions()

    /** Liest die letzten `days` Tage; leer, wenn keine Leseberechtigung erteilt ist. */
    suspend fun read(days: Long = 30): Pair<List<MetricPoint>, List<ForeignWorkout>?> {
        val granted = granted()
        val until = Instant.now()
        val since = until.minusSeconds(days * 86_400)
        val metrics = mutableListOf<MetricPoint>()

        if (permission(SleepSessionRecord::class) in granted) {
            records(SleepSessionRecord::class, since, until).forEach { night ->
                val stages = night.stages.map {
                    SleepStage(it.startTime.epochSecond, it.endTime.epochSecond, it.stage in ASLEEP)
                }
                metrics += MetricPoint(Metric.SLEEP, night.endTime.epochSecond, sleepHours(night.startTime.epochSecond, night.endTime.epochSecond, stages))
            }
        }
        if (permission(RestingHeartRateRecord::class) in granted) {
            records(RestingHeartRateRecord::class, since, until).forEach {
                metrics += MetricPoint(Metric.RESTING_HR, it.time.epochSecond, it.beatsPerMinute.toDouble())
            }
        }
        if (permission(HeartRateVariabilityRmssdRecord::class) in granted) {
            records(HeartRateVariabilityRmssdRecord::class, since, until).forEach {
                metrics += MetricPoint(Metric.HRV_RMSSD, it.time.epochSecond, it.heartRateVariabilityMillis)
            }
        }
        metrics += dailyTotals(granted, days)

        // Trainings: Liste muss für den Zeitraum vollständig sein (Server löscht Fehlendes).
        val workouts = if (permission(ExerciseSessionRecord::class) in granted) {
            records(ExerciseSessionRecord::class, since, until)
                // Was GymTracker selbst geschrieben hat, nicht zurückholen.
                .filter { it.metadata.dataOrigin.packageName != context.packageName }
                .map {
                    ForeignWorkout(
                        id = it.metadata.id,
                        start = it.startTime.epochSecond,
                        end = it.endTime.epochSecond,
                        type = WORKOUT_TYPES[it.exerciseType] ?: "other_workout",
                        title = it.title,
                        source = it.metadata.dataOrigin.packageName,
                    )
                }
        } else {
            null
        }
        return metrics to workouts
    }

    /** Schritte und aktive Energie je Kalendertag – Health Connect rechnet Doppeltes aus mehreren Apps heraus. */
    private suspend fun dailyTotals(granted: Set<String>, days: Long): List<MetricPoint> {
        val steps = permission(StepsRecord::class) in granted
        val energy = permission(ActiveCaloriesBurnedRecord::class) in granted
        if (!steps && !energy) return emptyList()
        val zone = ZoneId.systemDefault()
        val today = LocalDate.now(zone)
        val request = AggregateGroupByPeriodRequest(
            metrics = buildSet {
                if (steps) add(StepsRecord.COUNT_TOTAL)
                if (energy) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
            },
            timeRangeFilter = TimeRangeFilter.between(today.minusDays(days).atStartOfDay(), today.plusDays(1).atStartOfDay()),
            timeRangeSlicer = Period.ofDays(1),
        )
        return client.aggregateGroupByPeriod(request).flatMap { day ->
            val time = day.startTime.atZone(zone).toEpochSecond()
            listOfNotNull(
                day.result[StepsRecord.COUNT_TOTAL]?.let { MetricPoint(Metric.STEPS, time, it.toDouble()) },
                day.result[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.let {
                    MetricPoint(Metric.ACTIVE_ENERGY, time, Math.round(it.inKilocalories).toDouble())
                },
            )
        }
    }

    private suspend fun <T : Record> records(type: KClass<T>, since: Instant, until: Instant): List<T> {
        val result = mutableListOf<T>()
        var pageToken: String? = null
        do {
            val response = client.readRecords(
                ReadRecordsRequest(type, TimeRangeFilter.between(since, until), pageSize = 1000, pageToken = pageToken),
            )
            result += response.records
            pageToken = response.pageToken
        } while (pageToken != null)
        return result
    }

    companion object {
        private val ASLEEP = setOf(
            SleepSessionRecord.STAGE_TYPE_SLEEPING,
            SleepSessionRecord.STAGE_TYPE_LIGHT,
            SleepSessionRecord.STAGE_TYPE_DEEP,
            SleepSessionRecord.STAGE_TYPE_REM,
        )

        /**
         * Trainingsarten → Schlüssel, die der Server übersetzt (WORKOUT_LABELS in
         * src/lib/health-connect.ts). Die Tabelle der Bibliothek ist intern, daher eigene.
         */
        val WORKOUT_TYPES: Map<Int, String> = mapOf(
            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING to "running",
            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL to "running_treadmill",
            ExerciseSessionRecord.EXERCISE_TYPE_WALKING to "walking",
            ExerciseSessionRecord.EXERCISE_TYPE_HIKING to "hiking",
            ExerciseSessionRecord.EXERCISE_TYPE_BIKING to "biking",
            ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY to "biking_stationary",
            ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL to "swimming_pool",
            ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER to "swimming_open_water",
            ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE to "rowing_machine",
            ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL to "elliptical",
            ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING to "stair_climbing",
            ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING_MACHINE to "stair_climbing_machine",
            ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING to "high_intensity_interval_training",
            ExerciseSessionRecord.EXERCISE_TYPE_YOGA to "yoga",
            ExerciseSessionRecord.EXERCISE_TYPE_PILATES to "pilates",
            ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING to "strength_training",
            ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING to "weightlifting",
            ExerciseSessionRecord.EXERCISE_TYPE_CALISTHENICS to "calisthenics",
            ExerciseSessionRecord.EXERCISE_TYPE_FOOTBALL_AMERICAN to "football_american",
            ExerciseSessionRecord.EXERCISE_TYPE_SOCCER to "soccer",
            ExerciseSessionRecord.EXERCISE_TYPE_TENNIS to "tennis",
            ExerciseSessionRecord.EXERCISE_TYPE_BADMINTON to "badminton",
        )

        private fun permission(type: KClass<out Record>) = HealthPermission.getReadPermission(type)

        val READ_PERMISSIONS = setOf(
            permission(SleepSessionRecord::class),
            permission(RestingHeartRateRecord::class),
            permission(HeartRateVariabilityRmssdRecord::class),
            permission(StepsRecord::class),
            permission(ActiveCaloriesBurnedRecord::class),
            permission(ExerciseSessionRecord::class),
        )

        /** Lesen im Hintergrund – nur, wenn Health Connect auf dem Gerät es kann. */
        fun backgroundPermission(context: Context): Set<String> {
            val client = HealthConnectClient.getOrCreate(context)
            val available = client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND) ==
                HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
            return if (available) setOf(HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND) else emptySet()
        }
    }
}
