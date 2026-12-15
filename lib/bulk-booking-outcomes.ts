export type BulkBookingRequest = { key: string; body: string };
export type BulkBookingOutcome =
  | { sourceRow: number; status: "confirmed" | "pending" }
  | { sourceRow: number; status: "failed"; message: string; requestId?: string; retry?: BulkBookingRequest };

export function summarizeBulkBookings(rows: BulkBookingOutcome[]) {
  return {
    confirmed: rows.filter((row) => row.status === "confirmed").length,
    pending: rows.filter((row) => row.status === "pending").length,
    failed: rows.filter((row) => row.status === "failed").length,
    retryable: rows.filter((row) => row.status === "failed" && row.retry).length,
  };
}

export function mergeBulkBookingRetries(original: BulkBookingOutcome[], updates: BulkBookingOutcome[]) {
  const retried = new Map(updates.map((row) => [row.sourceRow, row]));
  return original.map((row) => row.status === "failed" && row.retry ? retried.get(row.sourceRow) ?? row : row);
}

export function bulkBookingConfirmation(data: { lr_number?: string; master_awb?: string; provider_reference?: string; tracking_number?: string }) {
  return [data.lr_number, data.master_awb, data.provider_reference, data.tracking_number].some((value) => Boolean(value?.trim())) ? "confirmed" : "pending";
}

export async function runBulkBookingRows<T, R>(rows: T[], execute: (row: T) => Promise<R>) {
  const results: R[] = [];
  for (let start = 0; start < rows.length; start += 3) {
    results.push(...await Promise.all(rows.slice(start, start + 3).map(execute)));
  }
  return results;
}
