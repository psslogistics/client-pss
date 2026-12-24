"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AuthShell from "@/components/auth/auth-shell";

const passwordInput = "mt-2 h-12 w-full rounded-xl border border-[#dbe5f2] bg-[#f8fafc] px-3 text-sm outline-none focus:border-[#2563eb] focus:bg-white focus:ring-4 focus:ring-[#2563eb]/10";
type RecoveryStatus = "checking" | "ready" | "expired" | "unavailable";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [status, setStatus] = useState<RecoveryStatus>("checking");
  const [attempt, setAttempt] = useState(0);
  const [identity, setIdentity] = useState<{ user_id: string; session_id: string } | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const [closed, setClosed] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    void (async () => {
      try {
        const response = await fetch("/api/auth/recovery-status", { cache: "no-store", signal: controller.signal });
        const result = await response.json().catch(() => null) as { allowed?: boolean; user_id?: string; session_id?: string } | null;
        if (!current) return;
        if (response.status === 401) setStatus("expired");
        else if (response.ok && result?.allowed === true && typeof result.user_id === "string" && result.user_id && typeof result.session_id === "string" && result.session_id) {
          setIdentity({ user_id: result.user_id, session_id: result.session_id }); setStatus("ready");
        } else setStatus("unavailable");
      } catch { if (current) setStatus("unavailable"); }
      finally { window.clearTimeout(timeout); }
    })();
    return () => { current = false; controller.abort(); window.clearTimeout(timeout); };
  }, [attempt]);

  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => router.replace("/sign-in"), 900);
    return () => window.clearTimeout(timer);
  }, [done, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status !== "ready" || !identity || done || closed || inFlight.current) return;
    setError("");
    if (password.length < 8 || password !== confirm) { setError("Use at least 8 characters and matching passwords."); return; }
    inFlight.current = true;
    setPending(true);
    try {
      const response = await fetch("/api/auth/reset-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password, expected_user_id: identity.user_id, expected_session_id: identity.session_id }), signal: AbortSignal.timeout(45000), cache: "no-store" });
      const result = await response.json().catch(() => null) as { ok?: boolean; error?: string; password_changed?: boolean | null; setup_complete?: boolean; user_id?: string } | null;
      if (response.ok && result?.ok === true && result.password_changed === true && result.setup_complete === true && result.user_id === identity.user_id) {
        setPassword(""); setConfirm(""); setDone(true);
        return;
      }
      if (response.status === 401) { setPassword(""); setConfirm(""); setStatus("expired"); return; }
      if (response.status === 409 && result?.ok === false && result.password_changed === true && result.setup_complete === false) {
        // A server-side metadata step can fail after the credential changed.
        // Never instruct the person to repeat an already changed password.
        setPassword(""); setConfirm(""); setClosed(true); setError("Your password was updated, but the workspace confirmation could not complete. Contact PSS support before trying another change.");
        return;
      }
      if (!result || result.password_changed === null || response.ok || response.status >= 500) setClosed(true);
      setError(typeof result?.error === "string" && !response.ok ? result.error : "The server could not confirm the password update. Try signing in with your new password before requesting another reset link.");
    } catch {
      setClosed(true); setError("The server could not confirm the password update. Try signing in with your new password before requesting another reset link.");
    } finally { inFlight.current = false; setPending(false); }
  }

  if (status !== "ready") return <AuthShell eyebrow="Account security" title="Verify your reset link" description="Checking your secure password-reset session.">
    {status === "checking" && <p role="status" className="text-sm text-[#52627a]">Checking your reset link…</p>}
    {status === "expired" && <><p role="alert" className="text-sm text-red-700">This recovery link has expired or does not match your session. Request a new reset link from the sign-in screen.</p><Link href="/sign-in" className="mt-4 inline-block text-sm font-semibold text-[#2563eb]">Return to sign in</Link></>}
    {status === "unavailable" && <><p role="alert" className="text-sm text-red-700">Unable to verify your reset link. Please check your connection.</p><button type="button" className="mt-4 text-sm font-semibold text-[#2563eb]" onClick={() => { setStatus("checking"); setAttempt((value) => value + 1); }}>Retry verification</button></>}
  </AuthShell>;

  return <AuthShell eyebrow="Account security" title="Set a new password" description="Your email link verified this password-reset request. Choose a strong password for your client workspace.">
    <form onSubmit={submit} className="space-y-5">
      <label className="block text-xs font-semibold text-[#344259]">New password<input disabled={pending || done || closed} required minLength={8} type="password" autoComplete="new-password" placeholder="At least 8 characters" value={password} onChange={event => setPassword(event.target.value)} className={passwordInput} /></label>
      <label className="block text-xs font-semibold text-[#344259]">Confirm password<input disabled={pending || done || closed} required minLength={8} type="password" autoComplete="new-password" placeholder="Repeat your password" value={confirm} onChange={event => setConfirm(event.target.value)} className={passwordInput} /></label>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {done && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">Password updated. Redirecting…</p>}
      <button disabled={pending || done || closed} className="h-12 w-full rounded-xl bg-[#2563eb] text-sm font-semibold text-white shadow-lg shadow-[#2563eb]/20 disabled:opacity-60">{pending ? "Updating…" : "Update password"}</button>
      <Link href="/sign-in" className="block text-center text-xs font-semibold text-[#2563eb]">Return to sign in</Link>
    </form>
  </AuthShell>;
}
