import { shiftDay } from "./dates.ts";

export type StepDay = {
  day: string;
  steps: number;
  override_steps: number | null;
  is_final: boolean;
  observed_at: string;
  received_at: string;
};

export type StepIndex = ReadonlyMap<string, StepDay>;
export const MAX_DAILY_STEPS = 200_000;

export function validStepCount(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_DAILY_STEPS;
}

export const effectiveSteps = (day: StepDay) => day.override_steps ?? day.steps;

export function stepHistory(rows: StepDay[], through: string, days: number) {
  const dates = new Map(rows.map((row) => [row.day, row]));
  const slots = Array.from({ length: days }, (_, index) => {
    const day = shiftDay(through, index + 1 - days);
    return { day, record: dates.get(day) };
  });
  const recorded = slots.flatMap(({ record }) => record ? [record] : []);
  const complete = recorded.filter((row) => row.is_final);
  const average = complete.length ? complete.reduce((total, row) => total + effectiveSteps(row), 0) / complete.length : null;
  return { slots, recorded: recorded.length, complete: complete.length, average };
}

// Fictional records intentionally include one explicit zero and missing days.
export function sampleSteps(through: string) {
  return Array.from({ length: 90 }, (_, index): StepDay[] => {
    if (index % 13 === 7) return [];
    const day = shiftDay(through, -index);
    const stamp = day + "T20:00:00Z";
    const active = [1, 3, 5].includes(index % 7);
    const daily = (active ? 6300 : 2900) + (index * 863) % (active ? 6100 : 5100);
    return [{ day, steps: index === 0 ? 6800 : index === 5 ? 0 : daily,
      override_steps: null, is_final: index > 0, observed_at: stamp, received_at: stamp }];
  }).flat();
}
