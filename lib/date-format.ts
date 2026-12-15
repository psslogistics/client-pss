const dateOnlyPattern = /^(\d{4})-(\d{2})-(\d{2})/;

/** Return a local calendar date without allowing UTC conversion to change the day. */
export function localDateInput(value = new Date()) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

export function shiftLocalDays(value: Date, days: number) {
  const next = new Date(value);
  next.setDate(next.getDate() + days);
  return localDateInput(next);
}

/** Inclusive local calendar days and their exact, half-open UTC interval. */
export function localBillingRange(days: number, now: Date) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const endBefore = new Date(now);
  endBefore.setHours(0, 0, 0, 0);
  endBefore.setDate(endBefore.getDate() + 1);
  return { start: localDateInput(start), end: localDateInput(now), startAt: start.toISOString(), endBefore: endBefore.toISOString() };
}

/** Client-facing calendar dates are always rendered as DD-MM-YYYY. */
export function formatDate(value: unknown, fallback = "Not provided") {
  const raw = String(value ?? "").trim();
  if (!raw) return fallback;
  const dateOnly = raw.match(dateOnlyPattern);
  if (dateOnly) return `${dateOnly[3]}-${dateOnly[2]}-${dateOnly[1]}`;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return `${String(parsed.getDate()).padStart(2, "0")}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${parsed.getFullYear()}`;
}

export function formatDateTime(value: unknown, fallback = "Not provided") {
  const raw = String(value ?? "").trim();
  if (!raw) return fallback;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  const date = `${String(parsed.getDate()).padStart(2, "0")}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${parsed.getFullYear()}`;
  return `${date} ${String(parsed.getHours()).padStart(2, "0")}:${String(parsed.getMinutes()).padStart(2, "0")}`;
}
