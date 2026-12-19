export type WarehouseRow = Record<string, string | null | undefined>;
type WarehouseRead = (path: string, init: RequestInit) => Promise<{ data?: WarehouseRow }>;
type PickupOrigin = { line: string; city: string; state: string; pincode: string; name: string; phone: string };

const text = (value: string | null | undefined) => String(value ?? "").trim();
const comparable = (value: string | null | undefined) => text(value).toLowerCase();
const phone = (value: string | null | undefined) => text(value).replace(/\D/g, "").slice(-10);

// Search pages may contain the same ID twice, but never collapse distinct
// records just because they share a display name/address.
export function distinctWarehouseIds<T extends { id: string }>(rows: T[]) {
  const byId = new Map<string, T>();
  for (const row of rows) {
    if (row.id) byId.set(row.id, row);
  }
  return [...byId.values()];
}

export async function readExactWarehouse(read: WarehouseRead, warehouseId: string, signal?: AbortSignal) {
  if (!warehouseId) return null;
  const { data } = await read(`/v1/warehouses/${encodeURIComponent(warehouseId)}`, { cache: "no-store", signal });
  return data?.id === warehouseId ? data : null;
}

export function hasVerifiedDelhiveryWarehouse(row: WarehouseRow) {
  return comparable(row.provider) === "delhivery"
    && comparable(row.provider_status) === "active"
    && Boolean(text(row.provider_reference) && text(row.provider_name));
}

export function pickupWarehouseBlock(row: WarehouseRow | null, accountId: string, origin: PickupOrigin, refreshedOrigin: PickupOrigin | null) {
  if (!row || !refreshedOrigin) return "missing";
  if (accountId && text(row.provider_account_id) && text(row.provider_account_id) !== accountId) return "account";
  if (!hasVerifiedDelhiveryWarehouse(row)) return "unverified";
  // Compare the same projection used to display the saved warehouse. Older
  // rows may carry a phone prefix or city/state in a stored label. Carrier
  // identities and account binding above still come from the exact raw row.
  if (comparable(refreshedOrigin.line) !== comparable(origin.line)
    || comparable(refreshedOrigin.city) !== comparable(origin.city)
    || comparable(refreshedOrigin.state) !== comparable(origin.state)
    || comparable(refreshedOrigin.pincode) !== comparable(origin.pincode)
    || comparable(refreshedOrigin.name) !== comparable(origin.name)
    || phone(refreshedOrigin.phone) !== phone(origin.phone)) return "changed";
  return null;
}

export function warehouseManagementHref(id: string) {
  return `/dashboard/warehouseManagement?warehouse_id=${encodeURIComponent(id)}`;
}

export function warehouseBookingHref(id: string) {
  return `/dashboard/shipmentBooking?pickup_location_id=${encodeURIComponent(id)}`;
}
