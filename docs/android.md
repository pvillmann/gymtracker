# Android-App und Health Connect

Zurück zum [README](../README.md).

Die Android-App schreibt Daten aus GymTracker nach **Health Connect** auf dem
Handy. Andere Apps wie Google Health oder Samsung Health sehen sie dann. Nach
Health Connect können nur Apps auf dem Gerät schreiben, einen Server-Zugang
dafür gibt es nicht. Deshalb braucht es die App (#80).

**Stand (Phase 1):** Die App gleicht Gewichte ab, und zwar nur die Messungen
der Waage über `/wiegen`. Werte aus Apple Health, Feelfit oder von Hand gehen
nicht mit, weil Google nur selbst erzeugte Daten erlaubt. Trainings und Essen
folgen. Danach öffnet die App GymTracker selbst, als Trusted Web Activity in
Chrome, damit die Waage per Bluetooth weiter funktioniert.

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
  "weights": [{ "id": "gt-weight-1764652246", "time": 1764652246, "kg": 105.3, "version": 1 }]
}
```

Was die App im Zeitraum `window` geschrieben hat und hier fehlt, gilt als
gelöscht. Ein höheres `format`, als die App kennt, meldet sie als „App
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
