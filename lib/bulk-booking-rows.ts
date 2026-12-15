/**
 * Keep each nonempty input row visible in review. Only flag repetitions of
 * the known shipment fields, never merge shipments just because a lane and
 * description happen to match.
 */
export function indexBulkBookingRows(rows: string[][], knownColumns: readonly string[]) {
  const [header = [], ...data] = rows;
  const headers = header.map(cell => cell.trim().toLowerCase());
  const lookup = knownColumns.map(name => headers.indexOf(name));
  const firstSeen = new Map<string, number>();
  return data.flatMap((cells, index) => {
    if (!cells.some(cell => cell.trim())) return [];
    const sourceRow = index + 2;
    const fingerprint = JSON.stringify(lookup.map(column => cells[column]?.trim() ?? ""));
    const duplicateOf = firstSeen.get(fingerprint);
    if (!duplicateOf) firstSeen.set(fingerprint, sourceRow);
    return [{ headers, cells, sourceRow, duplicateOf }];
  });
}
