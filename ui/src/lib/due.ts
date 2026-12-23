import { LOCALE } from "./locale.js";
// 2.10: dates on screen. due_on is a calendar day (YYYY-MM-DD); time_after an instant. Both read in
// the browser's time zone.

const DAY = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" });
const DAY_YEAR = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", year: "numeric" });

// A bare day is read at local noon, so no time zone moves it to the day before.
const asDate = (on: string) => (/^\d{4}-\d{2}-\d{2}$/.test(on) ? new Date(`${on}T12:00:00`) : new Date(on));

/** "24 oct" (with the year when it is not this one). */
export function dayText(on: string, nowMs = Date.now()): string {
  const d = asDate(on);
  const text = (d.getFullYear() === new Date(nowMs).getFullYear() ? DAY : DAY_YEAR).format(d);
  return text.replace(/\./g, "");
}

export type Upcoming = { key: string; title: string; on: string; kind: "due" | "time_after" };
