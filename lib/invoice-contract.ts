export function invoiceNumberForLr(lrNumber: unknown, fallback = "PENDING-REFERENCE") {
  const value = String(lrNumber ?? "").trim();
  const safe = (value || fallback).replace(/[^A-Za-z0-9-]/g, "-");
  return `INV-${safe}`;
}

export function cycleInvoiceNumber(start: string, end: string) {
  return `PSS-BILL-${start}-${end}`;
}

export function invoiceFileName(invoiceNumber: string) {
  return `${invoiceNumber.replace(/[^A-Za-z0-9_-]+/g, "_")}.pdf`;
}

const wordsBelowHundred = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function wordsUnderThousand(value: number): string {
  if (value < 20) return wordsBelowHundred[value];
  if (value < 100) return `${tens[Math.floor(value / 10)]}${value % 10 ? ` ${wordsBelowHundred[value % 10]}` : ""}`;
  return `${wordsBelowHundred[Math.floor(value / 100)]} Hundred${value % 100 ? ` ${wordsUnderThousand(value % 100)}` : ""}`;
}

export function amountInWords(value: number) {
  const paise = Math.max(0, Math.round((Number.isFinite(value) ? value : 0) * 100));
  if (!paise) return "Zero Only";
  const groups: Array<[number, string]> = [[10000000, "Crore"], [100000, "Lakh"], [1000, "Thousand"], [1, ""]];
  let remaining = Math.floor(paise / 100);
  const result: string[] = [];
  for (const [unit, label] of groups) {
    const count = Math.floor(remaining / unit);
    if (count) result.push(`${wordsUnderThousand(count)}${label ? ` ${label}` : ""}`);
    remaining %= unit;
  }
  if (!result.length) result.push("Zero");
  if (paise % 100) result.push(`and ${wordsBelowHundred[paise % 100] || wordsUnderThousand(paise % 100)} Paise`);
  return `${result.join(" ")} Only`;
}
