export const normalizeShipmentSearch = (query: string) => query.trim().slice(0, 120);

export function clientShipmentRegisterUrl(query: string, status: string, offset: number) {
  const search = normalizeShipmentSearch(query);
  return "/v1/shipments?" + new URLSearchParams({
    view: "client_register", limit: "50", offset: String(offset),
    ...(search ? { search } : {}),
    ...(status === "All" ? {} : { status: status.toLowerCase().replaceAll(" ", "_") }),
  });
}

export function clientShipmentDisplayReference(pssReference: string, orderId: string, shipmentId: string) {
  return pssReference || orderId || shipmentId;
}
