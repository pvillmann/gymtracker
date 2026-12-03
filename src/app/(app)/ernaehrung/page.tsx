import type { Metadata } from "next";
import Link from "next/link";

import { deleteMealAction } from "@/actions/nutrition";
import { ConfirmSubmitButton } from "@/components/ConfirmSubmitButton";
import { MealForm } from "@/components/MealForm";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { dayLabel, dayParam, parseDay, shiftDay } from "@/lib/days";
import { formatKg } from "@/lib/format";
import { goalsOverview } from "@/lib/services/goals";
import { averageOfLogged, dailyTotals, listMeals, startOfDay, sumDay } from "@/lib/services/nutrition";

export const metadata: Metadata = { title: "Ernährung · GymTracker" };

const de = (value: number) => Math.round(value).toLocaleString("de-DE");
const time = (unix: number) =>
  new Date(unix * 1000).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

/**
 * Ernährung (Issue #60): eintragen – meist per Foto im Claude-Chat über MCP –,
 * Tagessumme gegen Ziel und Schnitt. Frühere Tage über `?tag=2026-11-27` (#78).
 */
export default async function NutritionPage({ searchParams }: { searchParams: Promise<{ tag?: string }> }) {
  const user = await requireUser();
  const { tag } = await searchParams;
  // Server-Komponente: wird pro Anfrage gerendert, die Uhrzeit ist gewollt.
  const now = new Date();
  const today = startOfDay(now);
  const day = parseDay(tag, now);
  const isToday = day === today;
  const [meals, totals, goals] = await Promise.all([
    listMeals(user.id, day, shiftDay(day, 1)),
    dailyTotals(user.id, 8, now),
    goalsOverview(user, now),
  ]);
  const dayTotal = sumDay(day, meals);
  const average = averageOfLogged(totals);
  const label = dayLabel(day, now);
  const href = (start: number) => (start === today ? "/ernaehrung" : `/ernaehrung?tag=${dayParam(start)}`);

  return (
    <>
      <PageHeader title="Ernährung" subtitle="Foto in den Claude-Chat – oder hier von Hand." />

      <nav aria-label="Tag wählen" className="mb-3 flex items-center justify-between gap-2">
        <Link href={href(shiftDay(day, -1))} className="rounded-xl px-3 py-2 text-sm font-medium text-accent hover:bg-surface-2">
          ‹ Vortag
        </Link>
        <p className="text-sm font-semibold" aria-live="polite">
          {label}
        </p>
        {isToday ? (
          <span className="px-3 py-2 text-sm text-transparent select-none" aria-hidden="true">
            Folgetag ›
          </span>
        ) : (
          <Link href={href(shiftDay(day, 1))} className="rounded-xl px-3 py-2 text-sm font-medium text-accent hover:bg-surface-2">
            Folgetag ›
          </Link>
        )}
      </nav>

      <Card className="mb-4 space-y-4">
        <Progress
          label={isToday ? "kcal heute" : "kcal"}
          value={dayTotal.kcal}
          target={goals.calorieTarget}
          unit=""
          missing={
            goals.calorieTarget
              ? null
              : !goals.goal
                ? "Ziel im Profil setzen, dann gibt es ein Kalorienziel."
                : "missing" in goals.expenditure
                  ? `Kalorienziel folgt: ${goals.expenditure.missing}.`
                  : null
          }
        />
        <Progress
          label={isToday ? "Eiweiß heute" : "Eiweiß"}
          value={dayTotal.proteinG}
          target={goals.protein.target}
          unit=" g"
          missing={null}
          note={`${
            goals.protein.target === goals.protein.upper
              ? `Ziel ${goals.protein.target} g, mindestens ${goals.protein.grams} g – beim Abnehmen das obere Ende`
              : `Ziel ${goals.protein.grams}–${goals.protein.upper} g`
          }: 1,6–2,0 g je kg${
            goals.protein.adjusted ? ` von ${formatKg(goals.protein.referenceKg)} kg (Gewicht bei BMI 25)` : ""
          }.`}
        />
        <p className="text-center text-xs text-faint">
          {average
            ? `Ø ${de(average.kcal)} kcal · ${de(average.proteinG)} g Eiweiß über ${average.days} ${average.days === 1 ? "Tag" : "Tage"} mit Einträgen`
            : "Der Schnitt erscheint nach dem ersten vollen Tag mit Einträgen."}
          {"kcal" in goals.expenditure ? ` · Verbrauch ~${de(goals.expenditure.kcal)} kcal` : ""}
        </p>
      </Card>

      <section className="mb-4">
        {/* Überschrift nur über einer Liste – über dem leeren Zustand sagt sie nichts. */}
        {meals.length > 0 ? (
          <h2 className="mb-2 px-1 text-sm font-semibold text-muted">
            {isToday ? "Mahlzeiten heute" : `Mahlzeiten ${label === "Gestern" ? "gestern" : `am ${label}`}`}
          </h2>
        ) : null}
        {meals.length === 0 ? (
          <EmptyState
            title={isToday ? "Noch nichts eingetragen" : "An diesem Tag ist nichts eingetragen"}
            description={
              isToday
                ? "Schick Claude im Chat ein Foto deiner Mahlzeit oder trag sie unten von Hand ein."
                : "Unten lässt sich etwas nachtragen."
            }
          />
        ) : (
          <Card className="divide-y divide-line p-0">
            {meals.map((meal) => (
              <div key={meal.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                <span className="w-11 shrink-0 text-faint tnum">{time(meal.eatenAt)}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{meal.description}</p>
                  <p className="text-xs text-faint tnum">
                    {de(meal.kcal)} kcal
                    {meal.proteinG !== null ? ` · ${de(meal.proteinG)} g Eiweiß` : ""} · {meal.confidence}
                    {meal.source === "manuell" ? " · von Hand" : ""}
                  </p>
                </div>
                <form action={deleteMealAction.bind(null, meal.id)}>
                  <ConfirmSubmitButton size="sm" variant="ghost" message={`„${meal.description}“ löschen?`}>
                    ×
                  </ConfirmSubmitButton>
                </form>
              </div>
            ))}
          </Card>
        )}
      </section>

      <details className="mb-6 rounded-2xl border border-line bg-surface p-4 text-sm">
        <summary className="cursor-pointer font-bold select-none">
          {isToday ? "Von Hand eintragen" : `Für ${label === "Gestern" ? "gestern" : label} nachtragen`}
        </summary>
        <div className="mt-3">
          {/* key: Beim Tageswechsel ein frisches Formular, nicht das alte mit Fehlermeldung. */}
          <MealForm key={day} day={isToday ? undefined : dayParam(day)} />
        </div>
      </details>

      <section className="mb-4">
        <h2 className="mb-2 px-1 text-sm font-semibold text-muted">Letzte 7 Tage</h2>
        <Card className="divide-y divide-line p-0">
          {totals
            .slice(-7)
            .reverse()
            .map((total) => (
              <Link
                key={total.day}
                href={href(total.day)}
                aria-current={total.day === day ? "page" : undefined}
                className={`flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm hover:bg-surface-2 ${
                  total.day === day ? "bg-accent/10" : ""
                }`}
              >
                <span className={total.day === day ? "font-semibold text-accent" : ""}>{dayLabel(total.day, now)}</span>
                <span className="text-faint tnum">
                  {total.meals ? `${de(total.kcal)} kcal · ${de(total.proteinG)} g Eiweiß` : "nichts eingetragen"}
                </span>
              </Link>
            ))}
        </Card>
      </section>

      <p className="mb-6 px-1 text-xs text-faint">
        Schätzungen aus Fotos liegen oft 20–50 % daneben. Für den Verlauf zählt, dass gleichbleibend geschätzt wird.
      </p>
    </>
  );
}

/** Wert gegen Ziel; ohne Ziel nur die Zahl. */
function Progress({
  label,
  value,
  target,
  unit,
  missing,
  note,
}: {
  label: string;
  value: number;
  target: number | null;
  unit: string;
  missing: string | null;
  note?: string;
}) {
  const share = target ? Math.min(1, value / target) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm text-muted">{label}</p>
        <p className="tnum">
          <strong className="text-2xl">
            {de(value)}
            {unit}
          </strong>
          {target ? (
            <span className="text-sm text-faint">
              {" "}
              / {de(target)}
              {unit}
            </span>
          ) : null}
        </p>
      </div>
      {target ? (
        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2" role="presentation">
          <div
            className={value > target * 1.1 && unit === "" ? "h-full bg-down" : "h-full bg-accent"}
            style={{ width: `${Math.round(share * 100)}%` }}
          />
        </div>
      ) : null}
      {missing ? <p className="mt-1 text-xs text-faint">{missing}</p> : null}
      {note ? <p className="mt-1 text-xs text-faint">{note}</p> : null}
    </div>
  );
}
