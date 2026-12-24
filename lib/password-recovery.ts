export const recoveryCookieName = "pss_password_recovery";
export const recoveryCookieOptions = (secure: boolean, maxAge = 600) => ({
  httpOnly: true,
  secure,
  sameSite: "lax" as const,
  maxAge,
  path: "/api/auth",
});

const recoveryLifetimeMs = 600_000;
export function recoveryIdentity(userId: string, sessionId: string, now = Date.now()): string {
  // Host-only, HttpOnly marker minted after a successful recovery PKCE
  // exchange; no access token, password, or new signing key in the cookie.
  return JSON.stringify([userId, sessionId, now + recoveryLifetimeMs]);
}

export function hasRecoveryIdentity(cookie: string | undefined, userId: string, sessionId: string, now = Date.now()): boolean {
  if (!cookie) return false;
  try {
    const parsed: unknown = JSON.parse(cookie);
    return Array.isArray(parsed) && parsed.length === 3 && parsed[0] === userId && parsed[1] === sessionId && typeof parsed[2] === "number" && Number.isSafeInteger(parsed[2]) && parsed[2] > now && parsed[2] <= now + recoveryLifetimeMs;
  } catch { return false; }
}
