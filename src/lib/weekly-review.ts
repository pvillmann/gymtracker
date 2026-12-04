import { KCAL_PER_KG, GOALS, type GoalKey, type RateStatus } from "@/lib/goals";

/**
 * Wochenrückblick, Regelteil (Issue #60, Etappe 3): aus den Zahlen einer
 * Woche feste Hinweise. Rein und getestet – Haiku bekommt Fakten und Hinweise
 * und formuliert nur Rückmeldung und Korrekturen, rechnet aber nichts selbst.
 */

export type WeeklyFacts = {
  weekStart: number;
  training: {
    sessions: number;
    sessionsBefore: number;
    workingSets: number;
    volumeKg: number;
    volumeBeforeKg: number;
    /** Übungen ohne Fortschritt über die letzten drei Einheiten. */
    stalled: string[];
  };
  nutrition: {
    loggedDays: number;
    avgKcal: number | null;
    avgProteinG: number | null;
    proteinTargetG: number;
    /** Untere Grenze der Spanne; fehlt in Rückblicken vor #70. */
    proteinMinimumG?: number;
    daysBelowProtein: number;
    calorieTarget: number | null;
  };
  body: {
    trendStartKg: number | null;
    trendEndKg: number | null;
    kgPerWeek: number | null;
    pctPerWeek: number | null;
    rateStatus: RateStatus | null;
    goal: GoalKey | null;
    fatPercentNow: number | null;
    fatPercentBefore: number | null;
  };
  /**
   * Erholung aus Health Connect bzw. Apple Health (#80); „Before“ ist der
   * Schnitt der drei Wochen davor. Fehlt in Rückblicken vor #80.
   */
  recovery?: {
    sleepAvgH: number | null;
    sleepNights: number;
    restingHr: number | null;
    restingHrBefore: number | null;
    /** HRV in ms – RMSSD (Health Connect) oder SDNN (Apple), nie gemischt. */
    hrv: number | null;
    hrvBefore: number | null;
    hrvKind: "RMSSD" | "SDNN" | null;
    /** Trainings anderer Apps (Laufen, Rad …) in Minuten je Art. */
    otherWorkouts: Array<{ label: string; minutes: number }>;
  };
};

export type Hint = { kind: "nutrition" | "training" | "body" | "data"; text: string };

const de = (value: number, digits = 0) => value.toLocaleString("de-DE", { maximumFractionDigits: digits });
const round10 = (value: number) => Math.round(value / 10) * 10;

/** Feste Hinweise, wichtigste zuerst, höchstens fünf. */
export function weeklyHints(facts: WeeklyFacts): Hint[] {
  const hints: Hint[] = [];
  const { training, nutrition, body } = facts;

  if (nutrition.loggedDays > 0 && nutrition.loggedDays < 4) {
    hints.push({
      kind: "data",
      text: `Nur an ${nutrition.loggedDays} von 7 Tagen Essen eingetragen – Aussagen zur Ernährung sind wackelig.`,
    });
  }

  if (body.rateStatus && body.goal && body.kgPerWeek !== null && body.trendEndKg !== null) {
    const targetKgPerWeek = (GOALS[body.goal].ratePct / 100) * body.trendEndKg;
    // Wie viel kcal am Tag fehlen oder zu viel sind, um aufs Ziel zu kommen.
    const kcalPerDay = round10(((targetKgPerWeek - body.kgPerWeek) * KCAL_PER_KG) / 7);
    if (body.rateStatus === "zu-schnell" && body.goal !== "maintain" && GOALS[body.goal].ratePct < 0) {
      hints.push({
        kind: "body",
        text: `Abnahme mit ${de(Math.abs(body.pctPerWeek ?? 0), 1)} % pro Woche schneller als geplant – für den Muskelerhalt etwa ${de(Math.abs(kcalPerDay))} kcal am Tag mehr essen.`,
      });
    } else if (body.rateStatus === "zu-langsam") {
      hints.push({
        kind: "body",
        text: `Tempo langsamer als geplant – rechnerisch etwa ${de(Math.abs(kcalPerDay))} kcal am Tag ${kcalPerDay < 0 ? "weniger" : "mehr"}.`,
      });
    } else if (body.rateStatus === "falsche-richtung") {
      hints.push({ kind: "body", text: "Der Gewichtstrend läuft gegen das Ziel." });
    }
  }

  if (nutrition.loggedDays >= 3 && nutrition.daysBelowProtein >= Math.ceil(nutrition.loggedDays / 2)) {
    const minimum = nutrition.proteinMinimumG ?? nutrition.proteinTargetG;
    hints.push({
      kind: "nutrition",
      text:
        `Eiweiß an ${nutrition.daysBelowProtein} von ${nutrition.loggedDays} Tagen unter dem Minimum von ${minimum}\u00a0g ` +
        `(Ø ${de(nutrition.avgProteinG ?? 0)}\u00a0g` +
        // Ohne Abnehmziel sind Minimum und Ziel dasselbe – dann nicht doppelt nennen.
        (nutrition.proteinTargetG !== minimum ? `, Ziel ${nutrition.proteinTargetG}\u00a0g).` : ")."),
    });
  }

  const recovery = facts.recovery;
  // Unter 7 h gilt für Erwachsene als zu wenig (Konsens AASM/SRS 2015); ab 4 Nächten aussagekräftig.
  if (recovery && recovery.sleepAvgH !== null && recovery.sleepNights >= 4 && recovery.sleepAvgH < 6.5) {
    hints.push({
      kind: "body",
      text: `Schlaf im Schnitt ${de(recovery.sleepAvgH, 1)}\u00a0h an ${recovery.sleepNights} Nächten – zu wenig für gute Erholung.`,
    });
  }
  if (recovery && recovery.restingHr !== null && recovery.restingHrBefore !== null && recovery.restingHr >= recovery.restingHrBefore + 5) {
    hints.push({
      kind: "body",
      text: `Ruhepuls ${de(recovery.restingHr)} statt sonst ${de(recovery.restingHrBefore)} – oft ein Zeichen für zu wenig Erholung.`,
    });
  }

  if (training.stalled.length > 0) {
    hints.push({
      kind: "training",
      text: `Ohne Fortschritt seit drei Einheiten: ${training.stalled.slice(0, 3).join(", ")}.`,
    });
  }

  if (training.sessions === 0) {
    hints.push({ kind: "training", text: "Die ganze Woche kein Training." });
  } else if (training.sessionsBefore > 0 && training.sessions < training.sessionsBefore - 1) {
    hints.push({
      kind: "training",
      text: `${training.sessions} statt ${training.sessionsBefore} Trainings wie in der Woche davor.`,
    });
  }

  return hints.slice(0, 5);
}

/**
 * Stillstand: Bestwert (geschätztes 1RM) der letzten drei Einheiten nicht
 * höher als der beste davor. Braucht mindestens vier Einheiten.
 */
export function isStalled(sessionBests: number[]): boolean {
  if (sessionBests.length < 4) return false;
  const recent = sessionBests.slice(-3);
  const before = sessionBests.slice(0, -3);
  return Math.max(...recent) <= Math.max(...before) * 1.005;
}

/** Hat die Woche überhaupt etwas, worüber man schreiben kann? */
export function hasSubstance(facts: WeeklyFacts): boolean {
  return (
    facts.training.sessions > 0 ||
    facts.nutrition.loggedDays > 0 ||
    facts.body.trendEndKg !== null ||
    (facts.recovery?.sleepNights ?? 0) > 0 ||
    (facts.recovery?.otherWorkouts.length ?? 0) > 0
  );
}
