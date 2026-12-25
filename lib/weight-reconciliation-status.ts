type WeightStatus = { status?: string | null; provider_weight_received_at?: string | null };

export function parseWeightTimestamp(value?: string | null): Date | null {
  if (!value) return null;
  const normalized = value.trim().replace(" ", "T");
  const parsed = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : normalized + "Z");
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function isAwaitingProviderWeight(row: WeightStatus, bookingUnresolved: boolean): boolean {
  return !bookingUnresolved && !row.provider_weight_received_at &&
    !["resolved", "measured"].includes(String(row.status ?? "").toLowerCase());
}
