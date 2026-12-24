type Line = { code: string; label: string; amount: number; marker?: "*" };
export type RateCheckQuote = {
  provider_account_id?: string | null;
  provider_account_name?: string | null;
  account_code?: string;
  pricing_matrix_fallback?: boolean;
  serviceability_provenance?: string;
  serviceability_warning?: string | null;
  lane: string;
  chargeableWeightKg: number;
  total: number;
  lines: Line[];
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

export function readRateCheckQuote(envelope: unknown, requestedAccountId?: string): RateCheckQuote {
  const quote = isObject(envelope) ? envelope.data : undefined;
  if (!isObject(quote) || !nonempty(quote.lane) || !finite(quote.chargeableWeightKg) ||
    quote.chargeableWeightKg <= 0 || !finite(quote.total) || quote.total < 0 ||
    !Array.isArray(quote.lines) || !quote.lines.length || !quote.lines.every((line: unknown) =>
      isObject(line) && nonempty(line.code) && nonempty(line.label) && finite(line.amount) &&
      (line.marker === undefined || line.marker === "*")
    ) ||
    (quote.provider_account_id != null && !nonempty(quote.provider_account_id)) ||
    (quote.provider_account_name != null && !nonempty(quote.provider_account_name)) ||
    (quote.account_code !== undefined && !nonempty(quote.account_code)) ||
    (quote.pricing_matrix_fallback !== undefined && typeof quote.pricing_matrix_fallback !== "boolean") ||
    (quote.serviceability_provenance !== undefined && !nonempty(quote.serviceability_provenance)) ||
    (quote.serviceability_warning != null && typeof quote.serviceability_warning !== "string")
  ) throw new Error("The PSS rate-card preview returned an incomplete quote.");
  // Worker resolves the verified assigned account on every request. If the
  // account changed mid-request, do not overwrite a mismatched/null ID
  // with the requested ID and risk showing a charge for the wrong courier.
  if (requestedAccountId !== undefined && quote.provider_account_id !== requestedAccountId) throw new Error("The rate preview did not confirm the selected courier.");
  return quote as RateCheckQuote;
}

/** Do not expose raw courier responses as UI text. */
export function isRateCheckServiceabilityConfirmed(quote: RateCheckQuote): boolean {
  return (quote.serviceability_provenance === "live_provider" || quote.serviceability_provenance === "cached_provider") && !quote.serviceability_warning;
}
