const recorded = new WeakMap<Error, string>();

/** Local browser diagnostic only: never log customer data, path, error message or stack. */
export function clientErrorReference(error: Error & { digest?: string }, boundary: "route" | "global") {
  const prior = recorded.get(error);
  if (prior) return prior;
  const digest = typeof error.digest === "string" && /^\d{1,32}$/.test(error.digest) ? error.digest : undefined;
  const reference = digest ? "next-" + digest : "client-" + (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2));
  recorded.set(error, reference);
  console.error("PSS browser error", { boundary, reference });
  return reference;
}
