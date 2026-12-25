export type ClientSearchResult = {
  id: string;
  type: "Shipment" | "Invoice" | "Pickup" | "Page";
  title: string;
  detail: string;
  href: string;
  keywords: string;
};

function resultScore(result: ClientSearchResult, query: string) {
  const title = result.title.toLowerCase();
  const keywords = result.keywords.toLowerCase();
  if (title === query) return 100;
  if (title.startsWith(query)) return 80;
  if (title.includes(query)) return 60;
  if (keywords.startsWith(query)) return 45;
  if (keywords.includes(query)) return 25;
  return 0;
}

export function getClientSearchIndex(): ClientSearchResult[] {
  const pages: ClientSearchResult[] = [
    ["Dashboard", "/dashboard"],
    ["Booking", "/dashboard/shipmentBooking"],
    ["Tracking", "/dashboard/shipmentTracking"],
    ["Pickup", "/dashboard/pickupRequests"],
    ["RTO", "/dashboard/returnShipments"],
    ["Warehouses", "/dashboard/warehouseManagement"],
    ["NDR", "/dashboard/ndrManagement"],
    ["Exceptions", "/dashboard/exceptionsManagement"],
    ["Wallet", "/dashboard/walletManagement"],
    ["Billing", "/dashboard/billingInvoiceManagement"],
    ["Reports", "/dashboard/reportsAnalytics"],
    ["Support", "/dashboard/supportTicketCreation"],
    ["Notifications", "/dashboard/notificationsAlerts"],
    ["Profile", "/dashboard/profileAccountManagement"],
    ["Settings", "/dashboard/userSettings"],
  ].map(([title, href]) => ({ id: `page-${href}`, type: "Page", title, detail: "Open workspace page", href, keywords: `${title} page workspace` }));

  return pages;
}

export function searchClientMaster(query: string, records: ClientSearchResult[] = []) {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  return [...records, ...getClientSearchIndex()]
    .map((result) => ({ result, score: resultScore(result, normalized) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.result.title.localeCompare(b.result.title))
    .slice(0, 12)
    .map(({ result }) => result);
}

export const normalizeClientMasterSearch = (query: string) => query.trim().slice(0, 120);
export const clientMasterSearchUrl = (query: string) => "/v1/shipments?" + new URLSearchParams({
  view: "client_register", limit: "20", offset: "0", search: normalizeClientMasterSearch(query),
});
export function clientMasterSearchRows(rows: unknown, query: string): ClientSearchResult[] {
  if (!Array.isArray(rows)) throw new Error("Shipment search returned an invalid result.");
  const seen = new Set<string>();
  return rows.map((raw) => {
    if (!raw || typeof raw !== "object") throw new Error("Shipment search returned an invalid record.");
    const row = raw as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id.trim() : "";
    if (!id || seen.has(id)) throw new Error("Shipment search returned an invalid reference.");
    seen.add(id);
    const ref = ["lr_number", "master_awb", "tracking_number", "pickup_reference", "pss_reference", "provider_reference"].map(key => String(row[key] ?? "").trim()).find(Boolean);
    // The server's scoped literal search may match structured fields such
    // as address names and pickup references. Do not discard server matches
    // simply because the visible display label does not contain the query.
    const invoice = String(row.invoice_number ?? "").trim();
    return {
      id: "shipment-" + id, type: "Shipment" as const, title: ref || "Shipment",
      detail: [invoice ? "Invoice " + invoice : "", String(row.origin ?? "Not provided") + " → " + String(row.destination ?? "Not provided")].filter(Boolean).join(" · "),
      href: "/dashboard/shipmentTracking?id=" + encodeURIComponent(id),
      keywords: [query, id, ref, invoice, row.provider_booking_id, row.provider_pickup_id, row.box_awbs_json].join(" "),
    };
  });
}
