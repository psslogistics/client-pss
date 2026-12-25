import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { recoveryCookieName, recoveryCookieOptions, recoveryIdentity } from '@/lib/password-recovery'
import { verifiedPasswordSession } from '@/lib/server-password-change'

function safeNextPath(value: string | null) {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/dashboard';
  try {
    const candidate = new URL(value, 'https://pss-logistics.invalid');
    return candidate.origin === 'https://pss-logistics.invalid' ? `${candidate.pathname}${candidate.search}${candidate.hash}` : '/dashboard';
  } catch {
    return '/dashboard';
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const next = safeNextPath(url.searchParams.get('next'));
  const flowId = url.searchParams.get('sb_flow_id');
  const response = NextResponse.redirect(new URL(next, url.origin));
  response.headers.set('Cache-Control', 'private, no-store');
  const resetRequested = next === '/reset-password';
  const secure = url.protocol === 'https:' || process.env.NODE_ENV === 'production';
  if (code) {
    const supabase = await createClient();
    // The locked Auth SDK appends sb_flow_id to PKCE redirects. In a server
    // callback pass it explicitly, otherwise concurrent auth flows may use
    // the wrong legacy code verifier.
    const { data, error } = await supabase.auth.exchangeCodeForSession(code, flowId !== null ? { flowId } : undefined);
    if (!error && resetRequested && data.user && data.session && 'redirectType' in data && data.redirectType === 'recovery') {
      const verified = await verifiedPasswordSession(supabase);
      if (verified?.userId === data.user.id && verified.accessToken === data.session.access_token) {
        response.cookies.set(recoveryCookieName, recoveryIdentity(verified.userId, verified.sessionId), recoveryCookieOptions(secure));
        return response;
      }
    }
  }
  if (resetRequested) {
    const invalid = NextResponse.redirect(new URL('/reset-password?error=reset-link-required', url.origin));
    invalid.headers.set('Cache-Control', 'private, no-store');
    invalid.cookies.set(recoveryCookieName, '', recoveryCookieOptions(secure, 0));
    return invalid;
  }
  return response;
}
