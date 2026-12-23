// Display persisted weights; a pricing minimum is not a physical measurement.
export function positiveRecordedKg(value: unknown): number | null {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && !value.trim())) return null;
  const kilograms = Number(value);
  return Number.isFinite(kilograms) && kilograms > 0 ? kilograms : null;
}

export function recordedWeightLabel(value: unknown, missing = "Not recorded") {
  const kg = positiveRecordedKg(value);
  return kg === null ? missing : `${kg} kg`;
}

export function shipmentWeightRecord(row: Record<string, unknown>) {
  return {
    declaredKg: positiveRecordedKg(row.total_weight_kg),
    overrideKg: positiveRecordedKg(row.weight_override_kg),
  };
}

export type ChargeableWeightRecord = {
  chargeable_weight_kg?: number | string | null;
  pricing?: { chargeableWeightKg?: number | string | null } | null;
};

export function recordedChargeableWeightKg(record: ChargeableWeightRecord) {
  return positiveRecordedKg(record.chargeable_weight_kg) ?? positiveRecordedKg(record.pricing?.chargeableWeightKg);
}
