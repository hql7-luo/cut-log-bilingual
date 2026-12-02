import { mean } from "./analytics.ts";
import { shiftDay } from "./dates.ts";

export type StepDay = {
  day: string;
  steps: number;
  override_steps: number | null;
  is_final: boolean;
  observed_at: string;
  received_at: string;
};

export const effectiveSteps = (day: StepDay) => day.override_steps ?? day.steps;

export function stepHistory(rows: StepDay[], through: string, days: number) {
  const dates = new Map(rows.map((row) => [row.day, row]));
  const slots = Array.from({ length: days }, (_, index) => {
    const day = shiftDay(through, index + 1 - days);
    return { day, record: dates.get(day) };
  });
  const recorded = slots.flatMap(({ record }) => record ? [record] : []);
  const complete = recorded.filter((row) => row.is_final || row.override_steps !== null);
  return { slots, recorded: recorded.length, complete: complete.length, average: mean(complete.map(effectiveSteps)) };
}

// Fictional records intentionally include one explicit zero and missing days.
export function sampleSteps(through: string) {
  return Array.from({ length: 90 }, (_, index): StepDay[] => {
    if (index % 13 === 7) return [];
    const day = shiftDay(through, -index);
    const stamp = day + "T20:00:00Z";
    return [{ day, steps: index === 5 ? 0 : 3100 + (index * 811) % 5400,
      override_steps: null, is_final: index > 0, observed_at: stamp, received_at: stamp }];
  }).flat();
}
