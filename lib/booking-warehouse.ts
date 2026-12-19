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

export function pickupWarehouseBlock(row: WarehouseRow | null, accountId: string, origin: PickupOrigin) {
  if (!row) return "missing";
  if (accountId && text(row.provider_account_id) && text(row.provider_account_id) !== accountId) return "account";
  if (!hasVerifiedDelhiveryWarehouse(row)) return "unverified";
  if (comparable(row.address) !== comparable(origin.line)
    || comparable(row.city) !== comparable(origin.city)
    || comparable(row.state) !== comparable(origin.state)
    || comparable(row.pincode) !== comparable(origin.pincode)
    || comparable(row.contact_name) !== comparable(origin.name)
    || phone(row.contact) !== phone(origin.phone)) return "changed";
  return null;
}

export function warehouseManagementHref(id: string) {
  return `/dashboard/warehouseManagement?warehouse_id=${encodeURIComponent(id)}`;
}

export function warehouseBookingHref(id: string) {
  return `/dashboard/shipmentBooking?pickup_location_id=${encodeURIComponent(id)}`;
}
