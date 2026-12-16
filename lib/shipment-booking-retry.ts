type RetryRow = {
  status: string;
  courier: string;
  providerBookingId?: string;
  lr?: string;
  masterAwb?: string;
  courierTracking?: string;
};

export function shipmentBookingAction(row: RetryRow): "retry" | "check" | null {
  if (row.status !== "Exception" || !row.courier.toLowerCase().includes("delhivery")) return null;
  if ([row.lr, row.masterAwb, row.courierTracking].some((value) => value?.trim())) return null;
  return row.providerBookingId?.trim() ? "check" : "retry";
}
