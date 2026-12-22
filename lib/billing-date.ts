// Billing is presented in the account's India business calendar, independent of browser timezone.
const indiaDate = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });

export function billingDateKey(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const timestamp = raw.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:)/, "$1T$2");
  const date = new Date(bare ? timestamp : /(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp : `${timestamp}Z`);
  if (!Number.isFinite(date.getTime())) return null;
  if (bare) return date.toISOString().slice(0, 10) === raw ? raw : null;
  return indiaDate.format(date).split("/").reverse().join("-");
}

export function formatBillingDate(value: unknown, fallback = "Not provided") {
  return billingDateKey(value)?.split("-").reverse().join("-") ?? fallback;
}

export function indiaBillingRange(days: number, now: Date) {
  const end = billingDateKey(now.toISOString())!;
  const midnight = Date.parse(`${end}T00:00:00+05:30`);
  const dayMs = 86_400_000;
  const startAt = new Date(midnight - (days - 1) * dayMs).toISOString();
  return { start: billingDateKey(startAt)!, end, startAt, endBefore: new Date(midnight + dayMs).toISOString() };
}
