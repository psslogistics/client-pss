"use client";

import { Check, Info, TriangleAlert, X } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

export type ConfirmationToastTone = "success" | "error" | "info" | "warning";

export default function ConfirmationToast({ message, tone = "success", onClose, duration = 3200 }: { message: string; tone?: ConfirmationToastTone; onClose: () => void; duration?: number }) {
  const dismiss = useEffectEvent(onClose);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (tone === "error" || tone === "warning" || hovered || focused || duration <= 0) return;
    const timer = window.setTimeout(dismiss, duration);
    return () => window.clearTimeout(timer);
  }, [duration, tone, message, hovered, focused]);

  const styles = {
    success: { icon: Check, className: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
    error: { icon: TriangleAlert, className: "border-destructive/25 bg-destructive/10 text-destructive" },
    info: { icon: Info, className: "border-primary/25 bg-primary/10 text-primary" },
    warning: { icon: TriangleAlert, className: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  }[tone];
  const Icon = styles.icon;

  return <div role={tone === "error" ? "alert" : "status"} aria-live={tone === "error" ? "assertive" : "polite"} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocus={() => setFocused(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }} className={`fixed bottom-5 left-3 right-3 sm:left-auto sm:right-5 z-70 flex max-w-sm items-center gap-2 rounded-xl border px-3.5 py-3 text-xs font-medium shadow-xl backdrop-blur-xl ${styles.className}`}><Icon className="h-4 w-4 shrink-0" /><span className="min-w-0 break-words">{message}</span><button type="button" aria-label="Dismiss notification" onClick={onClose} className="ml-2 rounded-md p-1 opacity-70 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"><X className="h-3.5 w-3.5" /></button></div>;
}
