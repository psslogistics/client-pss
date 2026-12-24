"use client";

import { useEffect, useRef, useState } from "react";
import { Bell, Check, ChevronRight, CreditCard, KeyRound, LockKeyhole, PlugZap, SlidersHorizontal, WalletCards, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { getPssErrorDetails, pssApi } from "@/lib/pss-api";
import { createClient } from "@/lib/supabase/client";
import { SkeletonFormSection } from "@/components/ui/skeleton";

type Section = "preferences" | "notifications" | "security" | "billing" | "integrations";
type SettingsState = { warehouse: string; reportRange: string; notifications: Record<string, boolean>; lowBalance: string; billingEmail: string };
type ProviderState = { configured?: boolean; enabled?: boolean; health?: string; last_error_code?: string | null; capabilities?: string[]; activation_blockers?: string[] };
const initialSettings: SettingsState = { warehouse: "", reportRange: "Current month", notifications: { shipment: true, operations: true, finance: true, support: true }, lowBalance: "", billingEmail: "" };
const sections: { id: Section; label: string; description: string; icon: typeof SlidersHorizontal }[] = [
  { id: "preferences", label: "Workspace preferences", description: "Defaults used while operating shipments", icon: SlidersHorizontal },
  { id: "notifications", label: "Notifications", description: "Choose the events that need your attention", icon: Bell },
  { id: "security", label: "Security", description: "Protect this client account", icon: LockKeyhole },
  { id: "billing", label: "Wallet & billing", description: "Control finance alerts and delivery", icon: WalletCards },
  { id: "integrations", label: "Integrations", description: "Connections for future workflows", icon: PlugZap },
];
const input = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10";
const button = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-input px-3 text-xs font-semibold transition hover:bg-accent";

export default function Settings() {
  const [active, setActive] = useState<Section>("preferences");
  const [settings, setSettings] = useState(initialSettings);
  const [couriers, setCouriers] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  // Reset the request state before each explicit configuration reload.
  // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { let cancelled = false; setLoading(true); setLoadError(""); void Promise.allSettled([pssApi<{ data: { preferences?: Partial<SettingsState> & { courier?: string } } }>("/v1/preferences"), pssApi<{ data: Record<string, { enabled?: boolean; display_name?: string }> }>("/v1/client-courier-capabilities")]).then(([preferencesResult, providersResult]) => { if (cancelled) return; const failures: string[] = []; if (preferencesResult.status === "fulfilled") { const preferences = { ...(preferencesResult.value.data.preferences ?? {}) }; delete preferences.courier; setSettings((current) => ({ ...current, ...preferences })); } else failures.push(`preferences: ${getPssErrorDetails(preferencesResult.reason, "temporarily unavailable").message}`); if (providersResult.status === "fulfilled") setCouriers(Object.entries(providersResult.value.data ?? {}).filter(([, value]) => value.enabled === true).map(([provider, value]) => value.display_name ?? provider)); else failures.push(`available couriers: ${getPssErrorDetails(providersResult.reason, "temporarily unavailable").message}`); const message = failures.length ? `Some settings data could not be loaded — ${failures.join("; ")}` : ""; setLoadError(message); setNotice(message); }).finally(() => { if (!cancelled) setLoading(false); }); return () => { cancelled = true; }; }, [reloadKey]);
  const save = async (next: SettingsState = settings) => { setSettings(next); try { await pssApi("/v1/preferences", { method: "PUT", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ preferences: next }) }); setNotice("Settings saved."); } catch (error) { setNotice(`Settings could not be saved: ${getPssErrorDetails(error, "Settings could not be saved.").message}`); } };
  const update = <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => setSettings((current) => ({ ...current, [key]: value }));
  const toggleNotification = (key: string) => update("notifications", { ...settings.notifications, [key]: !settings.notifications[key] });
  return <div className="w-full">
    {notice && <div role="status" className="flex items-center justify-between rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"><span className="flex items-center gap-1.5"><Check className="size-3.5" />{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="Dismiss confirmation"><X className="size-3.5" /></button></div>}
    <div className="grid items-start gap-4 lg:grid-cols-[250px_minmax(0,1fr)]">
      <nav aria-label="Settings sections" className="h-fit self-start rounded-xl border border-border/70 bg-card p-2 shadow-sm lg:sticky lg:top-4">{sections.map((section) => { const Icon = section.icon; return <button key={section.id} type="button" onClick={() => { setActive(section.id); setNotice(""); }} className={cn("flex min-h-[58px] w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition", active === section.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")}><Icon className="size-4 shrink-0" /><span className="min-w-0 flex-1"><span className="block text-xs font-semibold">{section.label}</span><span className="mt-0.5 block truncate text-[10px] opacity-75">{section.description}</span></span><ChevronRight className="size-3.5 shrink-0 opacity-50" /></button>; })}</nav>
      <section className="min-w-0 overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
        {active === "preferences" && <Preferences settings={settings} update={update} save={save} couriers={couriers} loading={loading} loadError={loadError} retry={() => setReloadKey((value) => value + 1)} />}
        {active === "notifications" && <Notifications settings={settings} toggle={toggleNotification} save={save} />}
        {active === "security" && <Security setNotice={setNotice} />}
        {active === "billing" && <Billing settings={settings} update={update} save={save} />}
        {active === "integrations" && <Integrations />}
      </section>
    </div>
  </div>;
}

function SectionHeader({ title, detail, icon: Icon }: { title: string; detail: string; icon: typeof SlidersHorizontal }) { return <div className="border-b border-border/70 px-4 py-4 sm:px-5"><div className="flex items-center gap-2"><Icon className="size-4 text-primary" /><h2 className="text-sm font-semibold">{title}</h2></div><p className="mt-1 text-xs text-muted-foreground">{detail}</p></div>; }
function Choice({ label, value, selected, onClick }: { label: string; value: string; selected: boolean; onClick: () => void }) { return <button type="button" onClick={onClick} className={cn("border-b-2 px-1 py-2 text-left text-xs transition", selected ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:border-border hover:text-foreground")}><span className="block font-semibold">{label}</span><span className="mt-0.5 block text-[10px] opacity-70">{value}</span></button>; }
function Preferences({ settings, update, save, couriers, loading, loadError, retry }: { settings: SettingsState; update: <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => void; save: () => void; couriers: string[]; loading: boolean; loadError: string; retry: () => void }) { return <><SectionHeader title="Workspace preferences" detail="These defaults keep booking and reporting consistent across your account." icon={SlidersHorizontal} /><div className="space-y-5 p-4 sm:p-5">{loading ? <div className="space-y-5" role="status" aria-label="Loading workspace preferences" aria-busy="true"><SkeletonFormSection fields={3} /></div> : loadError ? <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"><p className="font-semibold">Workspace configuration is unavailable.</p><p className="mt-1 text-xs">{loadError}</p><button type="button" onClick={retry} className="mt-3 rounded-lg border border-destructive/30 px-3 py-2 text-xs font-semibold hover:bg-destructive/10">Retry configuration</button></div> : <><SettingGroup label="Available couriers" detail="Only couriers enabled for this client account are shown."><div className="grid gap-2 sm:grid-cols-2">{couriers.map((courier) => <div key={courier} className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/20 p-3"><span className="text-xs font-semibold">{courier[0].toUpperCase() + courier.slice(1)}</span><span className="rounded-full bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">Available</span></div>)}{!couriers.length && <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">No courier provider is currently available for this account.</p>}</div></SettingGroup><SettingGroup label="Default report range" detail="Applied when opening Reports; the range can still be changed there."><div className="flex flex-wrap gap-2">{["Current month", "Previous month", "Last 30 days"].map((range) => <Choice key={range} label={range} value="Reports and exports" selected={settings.reportRange === range} onClick={() => update("reportRange", range)} />)}</div></SettingGroup><SaveBar save={save} /></>}</div></>;
}
function Notifications({ settings, toggle, save }: { settings: SettingsState; toggle: (key: string) => void; save: () => void }) { const rows = [["shipment", "Shipment milestones", "Booking, pickup, in-transit, and delivery updates."], ["operations", "Operations attention", "NDR, exceptions, failed pickups, and RTO events."], ["finance", "Wallet and billing", "Low balance, invoices, weight disputes, and COD remittance."], ["support", "Support activity", "Ticket replies, escalations, and resolution updates."]]; return <><SectionHeader title="Notifications" detail="Keep important logistics events visible without filling the workspace with noise." icon={Bell} /><div className="divide-y divide-border/70 p-4 sm:p-5">{rows.map(([key, label, detail]) => <button key={key} type="button" onClick={() => toggle(key)} className="flex w-full items-center gap-3 py-3 text-left first:pt-0 last:pb-0"><span className={cn("grid size-5 place-items-center rounded-md border transition", settings.notifications[key] ? "border-primary bg-primary text-primary-foreground" : "border-input")}><Check className={cn("size-3", !settings.notifications[key] && "opacity-0")} /></span><span className="min-w-0 flex-1"><span className="block text-xs font-semibold">{label}</span><span className="mt-0.5 block text-[11px] text-muted-foreground">{detail}</span></span><span className="text-[10px] font-semibold text-muted-foreground">{settings.notifications[key] ? "On" : "Off"}</span></button>)}<SaveBar save={save} /></div></>; }
function Security({ setNotice }: { setNotice: (value: string) => void }) {
  const [identity, setIdentity] = useState<{ userId: string; sessionId: string } | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const opening = useRef(false);
  const sending = useRef(false);

  const close = () => {
    if (sending.current) return;
    setPassword(""); setConfirm(""); setIdentity(null);
  };
  const open = async () => {
    if (opening.current || sending.current) return;
    opening.current = true;
    try {
      const verified = await createClient().auth.getClaims();
      const claims = verified.data?.claims;
      if (verified.error || !claims?.sub || typeof claims.session_id !== "string" || !claims.session_id) throw new Error("Session unavailable");
      setPassword(""); setConfirm("");
      setIdentity({ userId: claims.sub, sessionId: claims.session_id });
      setNotice("");
    } catch { setNotice("Your session could not be verified. Sign in again before changing your password."); }
    finally { opening.current = false; }
  };

  const changePassword = async () => {
    if (!identity || sending.current) return;
    if (password.length < 8 || password !== confirm) { setNotice("Use a matching password of at least 8 characters."); return; }
    sending.current = true; setSaving(true);
    let closeAfter = false;
    try {
      const response = await fetch("/api/auth/change-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password, expected_user_id: identity.userId, expected_session_id: identity.sessionId }), cache: "no-store", signal: AbortSignal.timeout(45000) });
      const result = await response.json().catch(() => null) as { ok?: boolean; password_changed?: boolean | null; setup_complete?: boolean; user_id?: string; error?: string } | null;
      if (response.ok && result?.ok === true && result.password_changed === true && result.setup_complete === true && result.user_id === identity.userId) {
        closeAfter = true; setNotice("Password changed successfully.");
      } else if (response.status === 409 && result?.ok === false && result.password_changed === true && result.setup_complete === false) {
        closeAfter = true; setNotice("Your password was updated, but PSS could not confirm workspace setup. Contact support before another change.");
      } else if (!result || result.password_changed === null || response.ok || response.status >= 500) {
        closeAfter = true; setNotice("The password change could not be confirmed. Try signing in with the new password before another change.");
      } else {
        if ([401, 409].includes(response.status)) closeAfter = true;
        setNotice(typeof result.error === "string" ? result.error : "The password was not changed. Please try again.");
      }
    } catch {
      closeAfter = true; setNotice("The password change could not be confirmed. Try signing in with the new password before another change.");
    } finally {
      sending.current = false; setSaving(false);
      if (closeAfter) close();
    }
  };

  return <><SectionHeader title="Security" detail="Account protection controls for the current client user." icon={LockKeyhole} /><div className="space-y-3 p-4 sm:p-5"><ActionRow icon={KeyRound} title="Password" detail="Change the password for this signed-in account" action="Change password" onClick={() => void open()} /><ActionRow icon={LockKeyhole} title="Two-factor authentication" detail="MFA activation is managed by a PSS administrator for this account" action="Contact admin" onClick={() => setNotice("Ask a PSS administrator to activate MFA for this account.")} /><ActionRow icon={CreditCard} title="Active sessions" detail="Session revocation is managed by Supabase Auth administration" action="Contact admin" onClick={() => setNotice("Ask a PSS administrator to revoke active sessions.")} /></div>{identity && <div className="fixed inset-0 z-50 grid place-items-center bg-background/70 p-4" onClick={close}><div role="dialog" aria-modal="true" aria-label="Change password" className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-5 shadow-xl" onClick={(event) => event.stopPropagation()}><h2 className="text-base font-semibold">Change password</h2><input disabled={saving} required minLength={8} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="New password (at least 8 characters)" className={input} /><input disabled={saving} required minLength={8} type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder="Confirm new password" className={input} /><div className="flex justify-end gap-2"><button type="button" disabled={saving} className={button} onClick={close}>Cancel</button><button type="button" disabled={saving} className="h-9 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50" onClick={() => void changePassword()}>{saving ? "Saving…" : "Change password"}</button></div></div></div>}</>;
}
function Billing({ settings, update, save }: { settings: SettingsState; update: <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => void; save: () => void }) { return <><SectionHeader title="Wallet & billing preferences" detail="Choose how finance-related account events reach you." icon={WalletCards} /><div className="space-y-5 p-4 sm:p-5"><SettingGroup label="Low balance alert" detail="Show a notification when the wallet falls below this amount."><div className="max-w-xs"><div className="relative"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">₹</span><input className={cn(input, "pl-8")} inputMode="numeric" value={settings.lowBalance} onChange={(event) => update("lowBalance", event.target.value)} /></div></div></SettingGroup><SettingGroup label="Billing email" detail="Used for invoice and COD remittance notifications."><input className={input} type="email" value={settings.billingEmail} onChange={(event) => update("billingEmail", event.target.value)} /></SettingGroup><SaveBar save={save} /></div></>; }
function Integrations() {
  const [providers, setProviders] = useState<Record<string, ProviderState>>({});
  const [providerLoadError, setProviderLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => { void pssApi<{ data: Record<string, ProviderState> }>("/v1/client-courier-capabilities").then((result) => { setProviders(result.data ?? {}); setProviderLoadError(""); }).catch((error) => { const details = getPssErrorDetails(error, "Live courier availability is temporarily unavailable."); setProviderLoadError(`Courier availability could not be loaded: ${details.message}`); }); }, [reloadKey]);
  const providerEntries: Array<[string, ProviderState]> = Object.entries(providers).length ? Object.entries(providers).sort(([left], [right]) => left.localeCompare(right)) : ["delhivery", "trackon", "xpressbees", "rivigo"].map((provider) => [provider, { activation_blockers: [providerLoadError ? "live_status_unavailable" : "not_configured_for_this_account"] }]);
  return <><SectionHeader title="Integrations" detail="View courier connection status." icon={PlugZap} /><div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5"><div className="rounded-xl border border-border/70 p-4"><div className="flex items-center justify-between gap-3"><p className="text-xs font-semibold">Courier providers</p><span className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Managed by PSS</span></div>{providerLoadError && <div role="alert" className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-[10px] text-amber-800 dark:text-amber-200"><p>Live provider status is unavailable. Showing the last successful provider state where available.</p><p className="mt-1 opacity-80">{providerLoadError}</p><button type="button" onClick={() => { setProviderLoadError(""); setReloadKey((value) => value + 1); }} className="mt-2 font-semibold underline">Retry provider status</button></div>}<div className="mt-3 space-y-2">{providerEntries.map(([provider, state]) => { const degraded = state.health === "degraded"; const checking = state.health === "pending"; const label = degraded ? "Degraded" : checking ? "Checking" : state.enabled ? "Enabled" : state.configured ? "Unavailable" : "Unavailable"; return <div key={provider} className="rounded-lg bg-muted/40 px-3 py-2 text-xs"><div className="flex items-center justify-between gap-3"><span className="font-medium">{provider[0].toUpperCase() + provider.slice(1)}</span><span className={cn("rounded-full px-2 py-1 text-[10px] font-semibold", degraded ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : checking ? "bg-sky-500/15 text-sky-700 dark:text-sky-300" : state.enabled ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>{label}</span></div>{degraded && state.last_error_code ? <p className="mt-1 text-[10px] text-amber-700 dark:text-amber-300">Courier connection needs attention.</p> : null}{!state.enabled && !degraded && <p className="mt-1 text-[10px] text-muted-foreground">This courier is not available for your account.</p>}{state.capabilities?.length ? <p className="mt-1 text-[10px] text-muted-foreground">Capabilities: {state.capabilities.join(" · ")}</p> : null}</div>; })}</div></div><Placeholder title="API keys & webhooks" detail="API credentials are managed by PSS." /><Placeholder title="Sales channels" detail="No sales channels are connected yet." /><Placeholder title="Communication channels" detail="No communication channels are connected yet." /></div></>;
}
function SettingGroup({ label, detail, children }: { label: string; detail: string; children: React.ReactNode }) { return <div className="border-b border-border/50 pb-5 last:border-b-0"><p className="text-xs font-semibold">{label}</p><p className="mt-1 text-[11px] text-muted-foreground">{detail}</p><div className="mt-3">{children}</div></div>; }
function SaveBar({ save }: { save: () => void }) { return <div className="flex justify-end border-t border-border/70 pt-4"><button type="button" onClick={save} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90"><Check className="size-3.5" />Save changes</button></div>; }
function ActionRow({ icon: Icon, title, detail, action, onClick }: { icon: typeof KeyRound; title: string; detail: string; action: string; onClick: () => void }) { return <div className="flex items-center gap-3 border-b border-border/50 py-4 first:pt-0 last:border-b-0 last:pb-0"><Icon className="size-4 shrink-0 text-primary" /><div className="min-w-0 flex-1"><p className="text-xs font-semibold">{title}</p><p className="mt-0.5 text-[11px] text-muted-foreground">{detail}</p></div><button type="button" onClick={onClick} className={button}>{action}</button></div>; }
function Placeholder({ title, detail }: { title: string; detail: string }) { return <div className="border-b border-border/50 py-4 first:pt-0 last:border-b-0"><div className="flex items-center justify-between gap-3"><p className="text-xs font-semibold">{title}</p><span className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Unavailable</span></div><p className="mt-2 text-[11px] leading-5 text-muted-foreground">{detail}</p></div>; }
