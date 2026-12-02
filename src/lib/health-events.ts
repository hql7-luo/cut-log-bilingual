import { isDay } from "./dates.ts";
import { HEALTH_EVENT_KINDS, recordsOf, type HealthEvent, type Row } from "./model.ts";

export const eventLabels = {
  illness: ["生病或不适", "Illness or discomfort"], stress: ["考试或工作压力", "Exam or work stress"],
  travel: ["旅行", "Travel"], alcohol: ["饮酒", "Alcohol"], schedule: ["作息异常", "Schedule disruption"], other: ["其他", "Other"],
} as const;

export function validHealthEvent(value: HealthEvent, today: string) {
  return HEALTH_EVENT_KINDS.includes(value.category) && isDay(value.start) && isDay(value.end)
    && value.start <= value.end && value.end <= today && value.title.trim().length <= 60
    && value.note.length <= 400 && (value.category !== "other" || Boolean(value.title.trim()));
}

// Date windows are inclusive and use the same Pacific calendar keys as the health records.
export function eventsInRange(rows: Row[], from: string, through: string, omitExamples = false) {
  return recordsOf(rows, "health_event")
    .filter(({ sample, payload }) => (!omitExamples || !sample) && payload.start <= through && payload.end >= from)
    .sort((a, b) => b.payload.start.localeCompare(a.payload.start) || a.id.localeCompare(b.id));
}
