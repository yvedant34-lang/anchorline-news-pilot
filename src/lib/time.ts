// Market-time helpers. All market rules are in US Eastern time; the brief's times are IST.

const etFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  weekday: "short",
});

export interface EtParts {
  date: string; // YYYY-MM-DD
  hhmm: string; // HH:MM
  weekday: string; // Mon..Sun
}

export function etParts(d: Date): EtParts {
  const p = Object.fromEntries(etFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hhmm: `${p.hour}:${p.minute}`, weekday: p.weekday };
}

/** The instant a New York wall-clock time stands for, whatever the server's own time zone. */
export function etToDate(date: string, hhmm: string): Date | null {
  for (const offset of ["-05:00", "-04:00"]) {
    const d = new Date(`${date}T${hhmm}:00${offset}`);
    if (Number.isNaN(d.getTime())) return null;
    const p = etParts(d);
    if (p.date === date && p.hhmm === hhmm) return d;
  }
  return null;
}

export function istString(d: Date): string {
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function etString(d: Date): string {
  return d.toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }) + " ET";
}

export function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const t = h * 60 + m + minutes;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** Trading day number of `today` for a position entered on `entryDate`; entry day is day 1. */
export function tradingDayNumber(tradingDates: string[], entryDate: string, today: string): number {
  const sorted = [...tradingDates].sort();
  const i = sorted.indexOf(entryDate);
  const j = sorted.indexOf(today);
  if (i < 0 || j < 0) {
    // A date outside the calendar window: count trading dates between them instead.
    return sorted.filter((d) => d >= entryDate && d <= today).length;
  }
  return j - i + 1;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
