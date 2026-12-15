export function parseBulkBookingCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let closedQuote = false;
  const pushCell = () => {
    row.push(cell);
    cell = "";
    closedQuote = false;
  };
  const pushRow = () => {
    pushCell();
    rows.push(row);
    row = [];
  };
  const malformed = () => new Error(`CSV row ${rows.length + 1} has invalid quoting. Use the template and save as CSV again.`);
  const text = input.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; closedQuote = true; }
    } else if (c === ",") pushCell();
    else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      pushRow();
    } else if (c === '"' && !cell && !closedQuote) quoted = true;
    else if (closedQuote && (c === " " || c === "\t")) continue;
    else if (c === '"' || closedQuote) throw malformed();
    else cell += c;
  }
  if (quoted) throw malformed();
  if (row.length || cell || closedQuote) pushRow();
  const header = rows[0];
  if (!header?.some((field) => field.trim())) return [];
  const extraColumn = rows.findIndex((fields, i) => i > 0 && fields.slice(header.length).some((field) => field.trim()));
  if (extraColumn >= 0) throw new Error(`CSV row ${extraColumn + 1} has more columns than the header. Put addresses containing commas inside quotation marks.`);
  return rows;
}
