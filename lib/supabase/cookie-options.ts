import type { CookieOptions } from "@supabase/ssr";

// Preserve the SDK's host-only cookie name, encoding, JS-readable refresh
// mechanism and PKCE/recovery behavior. Production uses HTTPS; local
// development may use HTTP. Do not rehash passwords or force HttpOnly for
// browser-managed tokens without changing the whole auth architecture.
export const authCookieOptions: CookieOptions = {
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
};

export const AUTH_CACHE_HEADERS = {
  "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0",
  "Expires": "0",
  "Pragma": "no-cache",
};
