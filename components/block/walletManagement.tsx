"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CreditCard, History, RefreshCw, WalletCards } from "lucide-react";
import { getPssErrorDetails, pssApi } from "@/lib/pss-api";
import { SkeletonKpi, SkeletonTable } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/date-format";
import { createClient } from "@/lib/supabase/client";
import { absoluteAmount, isCredit, latestPostedWalletBalance, postedWalletBalance, readFinanceRegister, walletTotals } from "@/lib/finance-contract";

const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
type Tx = { id: string; type: string; amount: number; client_id?: string | null; balance_after?: number | null; reference?: string; status: string; created_at: string };

export default function WalletManagement() {
  const [transactions, setTransactions] = useState<Tx[]>([]); const [notice, setNotice] = useState(""); const [loadError, setLoadError] = useState(""); const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const load = () => {
    const request = ++generation.current;
    setLoading(true); setLoadError("");
    void (async () => {
      const auth = createClient().auth;
      const actor = (await auth.getSession()).data.session?.user.id;
      if (!actor) throw new Error("Your session has expired. Please sign in again.");
      const result = await pssApi<unknown>("/v1/wallet", { cache: "no-store", expectedUserId: actor });
      const rows = readFinanceRegister<Tx>(result, "wallet");
      if ((await auth.getSession()).data.session?.user.id !== actor) throw new Error("Your account changed. Reopen this workspace.");
      if (request === generation.current) { setTransactions(rows); setNotice(""); }
    })().catch((error) => {
      if (request !== generation.current) return;
      const details = getPssErrorDetails(error, "Wallet records are temporarily unavailable.");
      const message = `Wallet records could not be loaded: ${details.message}`;
      setLoadError(message); setNotice(message);
    }).finally(() => { if (request === generation.current) setLoading(false); });
  };
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); return () => { generation.current++; }; }, []);
  const totals = useMemo(() => walletTotals(transactions), [transactions]);
  const balance = latestPostedWalletBalance(transactions); const netMovement = totals.credits - totals.debits;
  return <div className="w-full space-y-5"><header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Wallet</p><h1 className="mt-1 text-2xl font-semibold tracking-tight">Funds and wallet activity</h1><p className="mt-1 text-sm text-muted-foreground">View your wallet balance and transaction history.</p></div><button disabled={loading} className="inline-flex h-9 items-center gap-2 rounded-lg border border-input px-3 text-xs font-semibold disabled:opacity-50" onClick={load}><RefreshCw className="size-3.5" />{loading ? "Loading…" : "Refresh"}</button></header>{loadError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"><span>Wallet data is unavailable. Please try again. {loadError}</span><button type="button" onClick={load} className="rounded border border-destructive/30 px-2 py-1 font-semibold hover:bg-destructive/10">Retry wallet</button></div>}<div className="grid gap-3 md:grid-cols-4 xl:grid-cols-7">{loading ? <>{Array.from({ length: 7 }, (_, index) => <SkeletonKpi key={index} />)}</> : <><div className="rounded-xl border border-primary/20 bg-primary/5 p-5"><WalletCards className="size-5 text-primary" /><p className="mt-3 text-xs text-muted-foreground">Latest posted balance</p><p className="mt-1 text-2xl font-semibold text-primary">{loadError ? "—" : balance === null ? "Not available" : money(balance)}</p></div><Kpi icon={<CreditCard className="size-5" />} label="Transactions" value={loadError ? "—" : String(transactions.length)} /><Kpi icon={<History className="size-5" />} label="Posted credits" value={loadError ? "—" : money(totals.credits)} /><Kpi icon={<History className="size-5" />} label="Posted debits" value={loadError ? "—" : money(totals.debits)} /><Kpi icon={<History className="size-5" />} label="Net movement" value={loadError ? "—" : money(netMovement)} /><Kpi icon={<History className="size-5" />} label="Pending amount" value={loadError ? "—" : money(totals.pending)} /><Kpi icon={<History className="size-5" />} label="Reversed amount" value={loadError ? "—" : money(totals.reversed)} /></>}</div><section className="overflow-hidden rounded-xl border border-border bg-card"><div className="border-b border-border p-4"><h2 className="text-sm font-semibold">Wallet transaction history</h2><p className="mt-1 text-xs text-muted-foreground">Activity totals cover the recent transactions shown below.</p></div>{loading ? <SkeletonTable rows={5} columns={6} /> : loadError ? <div className="grid min-h-[180px] place-items-center p-6 text-center text-sm text-muted-foreground">Transaction history is temporarily unavailable. Please try again.</div> : transactions.length ? <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-xs"><thead className="bg-muted/40 text-[10px] uppercase tracking-wider text-muted-foreground"><tr>{["Date", "Reference", "Type", "Amount", "Status", "Balance"].map((label) => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody className="divide-y divide-border/70">{transactions.map((item) => { const amount = absoluteAmount(item); const credit = isCredit(item); const rowBalance = postedWalletBalance(item); return <tr key={item.id}><td className="px-4 py-3">{formatDate(item.created_at)}</td><td className="px-4 py-3">{item.reference ?? "Reference unavailable"}</td><td className="px-4 py-3">{item.type}</td><td className={`px-4 py-3 font-semibold ${credit ? "text-emerald-700 dark:text-emerald-300" : "text-foreground"}`}>{credit ? "+" : "-"}{money(amount)}</td><td className="px-4 py-3">{item.status}</td><td className="px-4 py-3">{rowBalance === null ? "—" : money(rowBalance)}</td></tr>; })}</tbody></table></div> : <div className="grid min-h-[180px] place-items-center p-6 text-sm text-muted-foreground">No wallet transactions found.</div>}</section>{notice && !loadError && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}</div>;
}
function Kpi({ icon, label, value }: { icon: ReactNode; label: string; value: string }) { return <div className="rounded-xl border border-border bg-card p-5"><span className="text-primary">{icon}</span><p className="mt-3 text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold">{value}</p></div>; }
