// Display only explicit, recognized client-owned shipment metadata. Missing values
// must not be inferred from a carrier/account name, price, or provider payload.
const normalized = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";

export function shipmentServiceLabel(value: unknown): string {
  switch (normalized(value)) {
    case "b2b": return "B2B";
    case "b2c": return "B2C";
    case "b2bc": return "B2BC";
    default: return "Service type unknown";
  }
}

export function shipmentPaymentLabel(value: unknown): string {
  switch (normalized(value)) {
    case "prepaid": case "pre_paid": return "Prepaid";
    case "cod": case "cash_on_delivery": return "COD";
    case "to_pay": case "topay": return "To Pay";
    default: return "Payment unknown";
  }
}
