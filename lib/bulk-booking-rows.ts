/**
 * Keep each nonempty input row visible in review. Only flag repetitions of
 * the known shipment fields, never merge shipments just because a lane and
 * description happen to match.
 */
export function indexBulkBookingRows(rows: string[][], knownColumns: readonly string[]) {
  const [header = [], ...data] = rows;
  const headers = header.map(cell => cell.trim().toLowerCase());
  const duplicateHeader = knownColumns.find(name => headers.filter(header => header === name).length > 1);
  if (duplicateHeader) throw new Error(`CSV row 1 repeats the ${duplicateHeader} column. Use the template and remove duplicate columns.`);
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


export type BulkBoxDimension = { length: number; width: number; height: number; quantity: number };
export function parseBulkBoxGroups(groups: string, simple: string[], pieces: number): { dimensions: BulkBoxDimension[]; error?: string } {
  const failure = (error: string) => ({ dimensions: [], error });
  if (groups && simple.some(Boolean)) return failure("Use box_groups or the three single-size dimension columns, not both");
  if (!groups && !simple.some(Boolean)) return { dimensions: [] };
  const dimensions: BulkBoxDimension[] = [];
  if (groups) {
    for (const group of groups.split(";")) {
      const parts = group.trim().split(/\s*[x×]\s*/i);
      if (parts.length !== 4 || parts.some(value => !/^\d+(?:\.\d+)?$/.test(value))) return failure("Each box_groups entry must contain length x width x height x whole box count");
      const [length, width, height, quantity] = parts.map(Number);
      dimensions.push({ length, width, height, quantity });
    }
  } else {
    if (simple.length !== 3 || !simple.every(value => value.trim() && Number.isFinite(Number(value)) && Number(value) > 0)) return failure("Enter all three box dimensions in cm or leave them all blank");
    const [length, width, height] = simple.map(Number);
    dimensions.push({ length, width, height, quantity: pieces });
  }
  if (dimensions.some(item => ![item.length, item.width, item.height].every(value => Number.isFinite(value) && value > 0) || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || !Number.isFinite(item.length * item.width * item.height * item.quantity))) return failure("Box sizes must be positive finite numbers and counts must be whole numbers");
  if (dimensions.reduce((sum, item) => sum + item.quantity, 0) !== pieces) return failure("The total box group count must equal pieces");
  return { dimensions };
}
