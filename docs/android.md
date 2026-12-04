# Android-App und Health Connect

Zurück zum [README](../README.md).

Die Android-App schreibt Daten aus GymTracker nach **Health Connect** auf dem
Handy. Andere Apps wie Google Health oder Samsung Health sehen sie dann. Nach
Health Connect können nur Apps auf dem Gerät schreiben, einen Server-Zugang
dafür gibt es nicht. Deshalb braucht es die App (#80).

**Stand:** Die App schreibt nach Health Connect:

| GymTracker | Health Connect |
| --- | --- |
| Messung der Waage über `/wiegen` | Gewicht (automatisch gemessen, Gerät Waage) |
| Mahlzeit | Ernährung: kcal, Eiweiß, Kohlenhydrate, Fett, Name |
| abgeschlossenes Training | Krafttraining mit Planname; jeder Arbeitssatz als Abschnitt mit Wiederholungen |

Werte aus Apple Health, Feelfit oder von Hand gehen nicht mit, weil Google
nur selbst erzeugte Daten erlaubt. Die Körperfett-**Schätzung** bleibt
bewusst draußen, weil sie dort wie ein Messwert aussähe.

**Grenzen bei Trainings:**
- Gewicht pro Satz kennt Health Connect 1.1.0 nicht.
- Aufwärmsätze zählen nicht.
- Die Übung wird auf einen der festen Typen abgebildet (`src/lib/health-connect.ts`):
  - Bankdrücken und Brustpresse → Bankdrücken
  - Kniebeuge, Beinpresse, Latzug, Kreuzheben usw. → jeweils ihr eigener Typ
  - alles andere → allgemeines Krafttraining
- Gespeichert ist nur, wann ein Satz fertig war. Seine Dauer wird geschätzt, etwa 4 s je Wiederholung.

**Gegenrichtung:** Die App liest aus Health Connect, was für die
Trainingsplanung zählt, jeweils die letzten 30 Tage, und schickt es an
`POST /api/sync`:

| Health Connect | GymTracker |
| --- | --- |
| Schlaf | Schlafdauer pro Nacht. Mit Schlafphasen zählen nur die Schlafphasen |
| Ruhepuls | Ruhepuls |
| HRV (RMSSD) | eigene Reihe „HRV (RMSSD)“, nicht mit SDNN aus Apple Health gemischt |
| Schritte, aktive Kalorien | Tagessummen. Health Connect rechnet Doppeltes aus mehreren Apps heraus |
| Trainings anderer Apps | Liste auf „Körper“, Minuten je Art im Wochenrückblick. Was GymTracker selbst geschrieben hat, wird nicht zurückgeholt |

Der Wochenrückblick vergleicht Schlaf, Ruhepuls und HRV mit den drei Wochen
davor. Er gibt einen Hinweis bei Schlaf unter 6,5 h im Schnitt (ab 4 Nächten)
und bei einem Ruhepuls, der mindestens 5 Schläge über dem Schnitt der Wochen
davor liegt. Haiku bekommt diese Werte mit.

Jede Art lässt sich in Health Connect einzeln erlauben. Lesen im
Hintergrund braucht ein eigenes Recht, das nicht jedes Gerät anbietet. Ohne
dieses Recht liest die App nur beim Abgleich per Knopf, das Schreiben läuft
trotzdem im Hintergrund.

**Als Nächstes:** Die App öffnet GymTracker selbst, als Trusted Web Activity
in Chrome, damit die Waage per Bluetooth weiter funktioniert.

## Einrichten

1. APK herunterladen: GitHub → Releases → **Android-App (neueste)** →
   `gymtracker.apk`. Auf dem Handy die Installation aus dieser Quelle
   erlauben.
2. In GymTracker unter **Einstellungen → Android-App und Health Connect**
   einen App-Schlüssel erzeugen. Er kann nur `/api/sync` lesen.
3. In der App die Adresse der Instanz und den Schlüssel eintragen,
   **Speichern** tippen.
4. **Health-Connect-Berechtigung erteilen**, dann **Jetzt abgleichen**.

Danach gleicht die App alle 6 Stunden im Hintergrund ab, sobald Netz da ist.
Was in GymTracker gelöscht wird, entfernt sie in den letzten 30 Tagen auch aus
Health Connect. Jeder Eintrag hat eine feste ID (`clientRecordId`), ein
wiederholter Abgleich überschreibt also statt zu verdoppeln.

## Schnittstelle

`GET /api/sync?days=30` (1–90) mit `Authorization: Bearer gyms_…`:

```json
{
  "format": 1,
  "window": { "from": 1764000000, "to": 1766592000 },
  "weights": [{ "id": "gt-weight-1764652246", "time": 1764652246, "kg": 105.3, "version": 1 }],
  "meals": [{ "id": "gt-meal-…", "time": 1764660000, "name": "Skyr", "kcal": 300, "proteinG": 30, "carbsG": null, "fatG": 2.5, "version": 1 }],
  "workouts": [{ "id": "gt-workout-…", "time": 1764680000, "end": 1764683600, "title": "Brust", "version": 1766592000,
                 "segments": [{ "start": 1764680568, "end": 1764680600, "type": "BENCH_PRESS", "reps": 8 }] }]
}
```

`POST /api/sync` (Gegenrichtung) nimmt
`{ window, metrics: [{ metric, time, value }], workouts: [{ id, start, end, type, title, source }] }`
an. `metric` ist einer von `sleep`, `resting_hr`, `hrv_rmssd`, `steps` oder
`active_energy`. Unplausible Werte fallen weg. Trainings anderer Apps, die
im `window` fehlen, gelten als gelöscht.

Was die App im Zeitraum `window` geschrieben hat und hier fehlt, gilt als
gelöscht. Trainings tragen als `version` den Zeitpunkt des Abgleichs, weil sie
sich nachträglich ändern lassen. Jeder Abgleich überschreibt sie deshalb. Ein höheres `format`, als die App kennt, meldet sie als „App
aktualisieren“.

## Bauen

```bash
cd android
./gradlew testDebugUnitTest lintDebug assembleRelease
```

Gebaut wird mit Java 21 und dem Android SDK (Plattform 36). Die CI
(`.github/workflows/android.yml`) baut bei Änderungen unter `android/` und
veröffentlicht auf `main` den Release `android-latest`.

**Signatur:** Damit sich Updates über die installierte App legen lassen,
braucht die CI einen festen Schlüssel. Er liegt in den Repository-Secrets
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`
und `ANDROID_KEY_PASSWORD`. Ohne sie signiert jeder Lauf mit einem anderen
Debug-Schlüssel. Ein Update geht dann nur nach Deinstallation, wobei Adresse
und Schlüssel neu eingetragen werden müssen.
