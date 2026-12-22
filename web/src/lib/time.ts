const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;
const TIME_PATTERN = /^(?<hour>\d{2}):(?<minute>\d{2})$/u;

/** 0 時からの分 (ルーターの time_begin・time_end) を、`<input type="time">` の値 (HH:MM) にする */
export function minutesToTime(minutes: number): string {
  const normalized = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hour = Math.floor(normalized / MINUTES_PER_HOUR);
  const minute = normalized % MINUTES_PER_HOUR;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** `<input type="time">` の値 (HH:MM) を 0 時からの分にする。読めなければ null */
export function timeToMinutes(time: string): number | null {
  const match = TIME_PATTERN.exec(time);
  if (match?.groups === undefined) {
    return null;
  }
  const hour = Number(match.groups["hour"]);
  const minute = Number(match.groups["minute"]);
  return hour < 24 && minute < MINUTES_PER_HOUR ? hour * MINUTES_PER_HOUR + minute : null;
}

/** ルーターが数値か数字の文字列で返す、0 時からの分。どちらでもなければ null */
export function routerMinutes(value: unknown): number | null {
  const minutes = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof minutes === "number" && Number.isInteger(minutes) ? minutes : null;
}
