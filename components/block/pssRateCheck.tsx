"use client";

import { useEffect, useRef, useState } from "react";
import { Calculator, ChevronDown } from "lucide-react";
import { clientReadinessFlags } from "@/lib/client-readiness-flags";
import { pssApi } from "@/lib/pss-api";
import { delhiveryB2BAccountLabel } from "@/lib/client-pricing-data";
import { blankRateCheckBoxGroup, maxRateCheckBoxGroups, rateCheckPackages, type RateCheckBoxGroup } from "@/lib/rate-check-packages";
import { isRateCheckServiceabilityConfirmed, readRateCheckQuote, type RateCheckQuote } from "@/lib/rate-check-quote";
import { PincodeLocationHint, usePincodeLocation } from "@/components/ui/pincodeLocation";

const field = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary";
type Account = { id: string; provider: string; account_name: string; account_type?: string; status?: string; enabled?: boolean; explicitly_configured?: boolean; eligible_for_quotes?: boolean };
type RiskType = "owner" | "carrier";

const publicServiceLabel = "PSS Delhivery B2B service";

export default function PssRateCheck() {
  const [form, setForm] = useState({ origin_pincode: "", destination_pincode: "", weight_kg: "", invoice_value: "" });
  const [boxGroups, setBoxGroups] = useState([blankRateCheckBoxGroup(1)]);
  const [removedGroup, setRemovedGroup] = useState<{group: RateCheckBoxGroup; index: number} | null>(null);
  const nextBoxGroupId = useRef(2);
  const [includeInsurance, setIncludeInsurance] = useState(false);
  const [riskType, setRiskType] = useState<RiskType>("owner");
  const [appointmentDelivery, setAppointmentDelivery] = useState(false);
  const [deliveryService, setDeliveryService] = useState("");
  const [paymentMode, setPaymentMode] = useState("prepaid");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountsUnavailable, setAccountsUnavailable] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState("all");
  const [quotes, setQuotes] = useState<RateCheckQuote[]>([]);
  const requestId = useRef(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const originLocation = usePincodeLocation(form.origin_pincode);
  const destinationLocation = usePincodeLocation(form.destination_pincode);

  useEffect(() => {
    let active = true;
    void pssApi<{ data: Account[] }>("/v1/provider-account-policies").then(({ data }) => {
      if (!active) return;
      // Delhivery B2B accounts may use either the production or b2b account type.
      const eligibleAccounts = (data ?? []).filter((account) =>
        account.provider.trim().toLowerCase() === "delhivery" &&
        account.enabled !== false && account.explicitly_configured === true && account.eligible_for_quotes !== false
      );
      setAccounts(eligibleAccounts);
      setSelectedAccountId((current) => current === "all" || eligibleAccounts.some((account) => account.id === current) ? current : "all");
    }).catch(() => {
      if (active) setAccountsUnavailable(true);
    }).finally(() => {
      if (active) setAccountsLoading(false);
    });
    return () => { active = false; };
  }, []);

  const invalidateQuote = () => { setRemovedGroup(null); requestId.current++; setLoading(false); setError(""); setQuotes([]); };
  const update = (key: keyof typeof form, value: string) => { invalidateQuote(); setForm((current) => ({ ...current, [key]: value })); };
  const calculate = async () => {
    if (accountsLoading || loading) return;
    setRemovedGroup(null);
    const currentRequestId = ++requestId.current;
    const selectedAccounts = selectedAccountId === "all" ? accounts : accounts.filter((account) => account.id === selectedAccountId);
    const requestedAccounts: Array<Account | null> = selectedAccounts.length ? selectedAccounts : [null];
    if (![form.origin_pincode, form.destination_pincode].every(pin => /^\d{6}$/.test(pin))) { setError("Enter six digits for both pickup and delivery pincodes."); return; }
    const weight = Number(form.weight_kg);
    const invoiceValue = Number(form.invoice_value);
    if (!form.weight_kg.trim() || !Number.isFinite(weight) || weight <= 0) { setError("Enter a weight greater than 0 kg before calculating."); return; }
    if (!form.invoice_value.trim() || !Number.isFinite(invoiceValue) || invoiceValue < 0) { setError("Enter a valid invoice value of ₹0 or more before calculating."); return; }
    const packages = rateCheckPackages(boxGroups);
    if (packages.error !== undefined) { setError(packages.error); return; }
    const { dimensions, legacyVolumeKg: volumeWeightKg } = packages;
    setLoading(true); setError(""); setQuotes([]);
    try {
      const results = await Promise.allSettled(requestedAccounts.map(async (account) => {
        const response = await pssApi<unknown>("/v1/pricing/quotes", { method: "POST", body: JSON.stringify({ origin_pincode: form.origin_pincode, destination_pincode: form.destination_pincode, actual_weight_kg: weight, dimensions, volumetric_weight_kg: volumeWeightKg, invoice_value: invoiceValue, ...(account ? { provider_account_id: account.id } : {}), payment_mode: paymentMode, appointment_delivery: appointmentDelivery, csd_army_mall: Boolean(deliveryService), delivery_service: deliveryService || undefined, include_insurance: includeInsurance, risk_type: includeInsurance ? riskType : undefined, preview_only: true }) });
        const quote = readRateCheckQuote(response, account?.id);
        return { ...quote, provider_account_id: account?.id ?? quote.provider_account_id ?? null, provider_account_name: account?.account_name ?? quote.provider_account_name ?? null };
      }));
      if (currentRequestId !== requestId.current) return;
      const successful = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
      if (!successful.length) throw new Error("The PSS rate-card preview could not be calculated.");
      // Keep one client-facing quote per assigned account. Internal provider
      // account names remain routing data; the render layer uses approved
      // public labels below.
      setQuotes(successful);
      if (selectedAccounts.length > 0 && successful.length < selectedAccounts.length) setError("Some selected accounts could not return a quote.");
    } catch (caught) { if (currentRequestId === requestId.current) setError(caught instanceof Error ? caught.message : "Unable to calculate the PSS rates."); }
    finally { if (currentRequestId === requestId.current) setLoading(false); }
  };
  const pincodeInput = (key: "origin_pincode" | "destination_pincode", label: string, lookup: ReturnType<typeof usePincodeLocation>) => <label className="space-y-1.5"><span className="text-xs font-medium">{label}</span><input className={field} inputMode="numeric" maxLength={6} placeholder="6-digit pincode" value={form[key]} onChange={(event) => update(key, event.target.value.replace(/\D/g, "").slice(0, 6))} /><PincodeLocationHint location={lookup.location} lookupState={lookup.lookupState} /></label>;
  const input = (key: keyof typeof form, label: string, type = "text", bounds?: { min: number; step: number | "any" }) => <label className="space-y-1.5"><span className="text-xs font-medium">{label}</span><input className={field} type={type} min={bounds?.min} step={bounds?.step} value={form[key]} onChange={(event) => update(key, event.target.value)} /></label>;
  const boxInput = (group: RateCheckBoxGroup, key: Exclude<keyof RateCheckBoxGroup, "id">, label: string) => (
    <label className="space-y-1.5"><span className="text-xs font-medium">{label}</span>
      <input className={field} type="number" min={key === "quantity" ? 1 : 0} step={key === "quantity" ? 1 : "any"} value={group[key]} onChange={(event) => {
        const value = event.target.value;
        invalidateQuote();
        setBoxGroups((rows) => rows.map((row) => row.id === group.id ? { ...row, [key]: value } : row));
      }} />
    </label>
  );
  const addBoxGroup = () => {
    invalidateQuote();
    const group = blankRateCheckBoxGroup(nextBoxGroupId.current++);
    setBoxGroups((rows) => rows.length < maxRateCheckBoxGroups ? [...rows, group] : rows);
  };
  const removeBoxGroup = (id: number) => {
    invalidateQuote();
    const index = boxGroups.findIndex((group) => group.id === id);
    if (boxGroups.length <= 1 || index < 0) return;
    if (clientReadinessFlags.rateDraftUndo) setRemovedGroup({group: boxGroups[index], index});
    setBoxGroups((rows) => rows.length > 1 ? rows.filter((row) => row.id !== id) : rows);
  };
  const undoRemoveBoxGroup = () => {
    if (!removedGroup || boxGroups.length >= maxRateCheckBoxGroups || boxGroups.some((group) => group.id === removedGroup.group.id)) return;
    const removed = removedGroup;
    invalidateQuote();
    setBoxGroups((rows) => [...rows.slice(0, removed.index), removed.group, ...rows.slice(removed.index)]);
  };
  const accountLabel = (account: Account, index: number) => delhiveryB2BAccountLabel(account.account_name) ?? `Delhivery B2B service ${index + 1}`;
  return <div className="w-full space-y-5"><header><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Pricing</p><h1 className="mt-1 text-2xl font-semibold tracking-tight">PSS B2B rate calculator</h1><p className="mt-1 text-sm text-muted-foreground">Calculate the PSS Logistics charge. Internal courier accounts and provider responses remain hidden.</p></header><div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]"><section className="space-y-4 rounded-xl border border-border bg-card p-4"><div className="flex items-center gap-2"><Calculator className="size-4 text-primary" /><h2 className="text-sm font-semibold">Shipment inputs</h2></div><div className="grid gap-3 sm:grid-cols-2">{pincodeInput("origin_pincode", "Pickup pincode", originLocation)}{pincodeInput("destination_pincode", "Delivery pincode", destinationLocation)}{input("weight_kg", "Weight (kg)", "number")}{input("invoice_value", "Invoice value (₹)", "number")}</div><fieldset className="space-y-3 rounded-lg border border-border p-3"><legend className="px-1 text-xs font-semibold">Box details (optional)</legend><p className="text-[11px] text-muted-foreground">Group boxes of the same size together. Add a box size for each different set of dimensions.</p>{boxGroups.map((group, index) => <fieldset key={group.id} className="space-y-2 rounded-lg border border-border/70 p-2"><legend className="px-1 text-xs">Box group {index + 1}</legend><div className="grid gap-3 sm:grid-cols-2">{boxInput(group, "quantity", "Number of boxes")}{boxInput(group, "length", "Length (cm)")}{boxInput(group, "width", "Width (cm)")}{boxInput(group, "height", "Height (cm)")}</div>{boxGroups.length > 1 && <button type="button" aria-label={`Remove box group ${index + 1}`} className="text-xs font-medium text-primary" onClick={() => removeBoxGroup(group.id)}>Remove box group</button>}</fieldset>)}{boxGroups.length < maxRateCheckBoxGroups && <button type="button" className="text-xs font-medium text-primary" onClick={addBoxGroup}>Add another box size</button>}{removedGroup && <div role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Box group removed from this draft. <button type="button" className="font-semibold text-primary underline" onClick={undoRemoveBoxGroup}>Undo removal</button></div>}</fieldset>{accounts.length > 0 && <label className="space-y-1.5"><span className="text-xs font-medium">Courier</span><select className={field} value={selectedAccountId} onChange={(event) => { setSelectedAccountId(event.target.value); invalidateQuote(); }}><option value="all">All couriers ({accounts.length})</option>{accounts.map((account, index) => <option key={account.id} value={account.id}>{accountLabel(account, index)}</option>)}</select></label>}<fieldset className="rounded-lg border border-border/70 bg-muted/20 p-3"><legend className="px-1 text-xs font-semibold">Additional services</legend><div className="flex flex-wrap items-center gap-3 text-xs"><label className="flex items-center gap-2">Payment mode<select className="rounded border border-input bg-background p-1" value={paymentMode} onChange={e => { setPaymentMode(e.target.value); invalidateQuote(); }}><option value="prepaid">Prepaid</option><option value="cod">COD</option><option value="to_pay">To Pay</option></select></label><label><input type="checkbox" checked={appointmentDelivery} onChange={e => { setAppointmentDelivery(e.target.checked); invalidateQuote(); }} /> Appointment delivery</label><label>Delivery type <select className="rounded border border-input bg-background p-1" value={deliveryService} onChange={e => { setDeliveryService(e.target.value); invalidateQuote(); }}><option value="">Normal</option><option value="csd_army">CSD / Army</option><option value="mall">Mall</option></select></label></div></fieldset><label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5"><input type="checkbox" checked={includeInsurance} onChange={(event) => { setIncludeInsurance(event.target.checked); invalidateQuote(); }} className="mt-0.5 size-4 accent-primary" /><span><span className="block text-xs font-semibold">Include risk cover</span><span className="mt-0.5 block text-[11px] text-muted-foreground">Adds the selected risk fee to the PSS quote.</span></span></label>{includeInsurance && <div className="rounded-lg border border-border/70 bg-muted/20 p-3"><p className="text-xs font-semibold">Risk responsibility</p><p className="mt-1 text-[11px] text-muted-foreground">Risk fees follow your selected courier’s rate card. Check the quote breakdown for the actual amount.</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" onClick={() => { setRiskType("owner"); invalidateQuote(); }} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${riskType === "owner" ? "border-primary bg-primary/5 text-primary" : "border-input text-muted-foreground"}`}>Owner Risk</button><button type="button" onClick={() => { setRiskType("carrier"); invalidateQuote(); }} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${riskType === "carrier" ? "border-primary bg-primary/5 text-primary" : "border-input text-muted-foreground"}`}>Carrier Risk</button></div></div>}<p className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">Service: <span className="font-semibold text-foreground">{publicServiceLabel}</span></p>{accountsUnavailable && <p role="status" className="text-xs text-muted-foreground">Courier accounts could not be loaded. A general PSS rate preview is still available.</p>}{error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}<button type="button" disabled={loading || accountsLoading} onClick={() => void calculate()} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">{accountsLoading ? "Loading courier accounts…" : loading ? "Calculating…" : "Calculate PSS rate"}</button></section><section className="rounded-xl border border-border bg-card p-4" aria-live="polite"><h2 className="text-sm font-semibold">PSS B2B quotes</h2>{quotes.length ? <div className="mt-4 space-y-2">{quotes.map((quote, index) => <details key={`${quote.provider_account_id ?? quote.account_code ?? "pss"}-${index}`} open className="group rounded-lg border border-border"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-3"><span className="min-w-0"><span className="block truncate text-sm font-semibold">{delhiveryB2BAccountLabel(quote.provider_account_name) ?? publicServiceLabel}</span><span className="mt-1 block text-xs text-muted-foreground">{quote.lane} · {quote.chargeableWeightKg.toLocaleString("en-IN", { maximumFractionDigits: 2 })} kg charged{quote.lines.some(line => line.code === "oda" && line.amount > 0) ? " · ODA charge applied" : ""}</span></span><span className="flex shrink-0 items-center gap-2"><strong>₹{quote.total.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong><ChevronDown className="size-4 transition-transform group-open:rotate-180" /></span></summary><div className="space-y-2 border-t border-border px-3 pb-3 pt-3">{!isRateCheckServiceabilityConfirmed(quote) && <p role="status" className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-2 text-xs">Rate-card estimate only. Pickup and delivery availability could not be confirmed. Check serviceability before booking.</p>}{quote.pricing_matrix_fallback && <p className="rounded-md bg-muted px-2 py-1 text-xs font-medium text-foreground">Shared Standard B2B rate (no account-specific rate configured)</p>}{quote.lines.map((line) => <div key={line.code} className="flex justify-between text-sm"><span>{line.label}{line.marker ?? ""}</span><span>₹{line.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span></div>)}<p className="border-t border-border pt-3 text-[11px] text-muted-foreground">Only the PSS Logistics client charge is shown. Courier rates and provider responses are never displayed.</p></div></details>)}</div> : <div className="grid min-h-[280px] place-items-center text-center text-sm text-muted-foreground">Enter shipment details and calculate to see your PSS charge.</div>}</section></div></div>;
}
