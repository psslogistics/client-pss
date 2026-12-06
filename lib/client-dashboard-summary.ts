type DashboardRow = Record<string, unknown>;
const asRecord = (value: unknown): DashboardRow => value !== null && typeof value === "object" && !Array.isArray(value) ? value as DashboardRow : {};
const toCount = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const countMap = (value: unknown) => Object.fromEntries(Object.entries(asRecord(value)).filter((entry): entry is [string,number] => toCount(entry[1]) !== null));

export function normalizeDashboardSummary(input: unknown) {
  const data = asRecord(input);
  const keys = ["shipments", "pickups", "billing", "wallet", "cod", "exceptions", "ndr", "activity"] as const;
  const readRows = (key: typeof keys[number]): DashboardRow[] => Array.isArray(data[key])
    ? data[key].filter((row: unknown): row is DashboardRow => row !== null && typeof row === "object" && !Array.isArray(row))
    : [];
  const shipments = readRows("shipments");
  const stats = asRecord(data.shipment_stats);
  return {
    incomplete: keys.some((key) => !Array.isArray(data[key])),
    activity: readRows("activity"),
    production: {
      shipments, pickups: readRows("pickups"), billing: readRows("billing"), wallet: readRows("wallet"),
      cod: readRows("cod"), exceptions: readRows("exceptions"), ndr: readRows("ndr"),
      pickupStats: { openCount: toCount(asRecord(data.pickup_stats).open_count) },
      shipmentStats: {
        total: toCount(stats.total) ?? shipments.length, delayed: toCount(stats.delayed) ?? 0,
        statuses: countMap(stats.statuses), providers: countMap(stats.providers),
      },
    },
  };
}
