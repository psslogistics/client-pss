import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { authCookieOptions, AUTH_CACHE_HEADERS } from './cookie-options'

export async function updateSession(request: NextRequest) {
  const privateResponse = request.nextUrl.pathname.startsWith('/dashboard') || request.nextUrl.pathname.startsWith('/auth/') || request.nextUrl.pathname.startsWith('/api/auth/');
  const protectCache = (target: NextResponse) => { Object.entries(AUTH_CACHE_HEADERS).forEach(([name, value]) => target.headers.set(name, value)); };
  let response = NextResponse.next({ request })
  if (privateResponse) protectCache(response);
  const redirect = (path: string) => {
    const target = NextResponse.redirect(new URL(path, request.url));
    // The SDK can refresh a session before access checks reject the route.
    // Carry outgoing cookies and private no-store headers onto the actual
    // redirect, never the middleware's internal forwarded request headers.
    response.cookies.getAll().forEach(cookie => target.cookies.set(cookie));
    protectCache(target);
    return target;
  };
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookieOptions: authCookieOptions,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (items, headers) => {
        items.forEach(({ name, value }) => request.cookies.set(name, value));
        const previous = response;
        response = NextResponse.next({ request });
        previous.cookies.getAll().forEach(cookie => response.cookies.set(cookie));
        for (const name of ["cache-control", "expires", "pragma"]) {
          const value = previous.headers.get(name);
          if (value !== null) response.headers.set(name, value);
        }
        items.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([name, value]) => response.headers.set(name, value));
        protectCache(response);
      },
    },
  })
  const claimsResult = await supabase.auth.getClaims()
  // Claim verification can briefly fail while a refreshed cookie is being
  // persisted during a client-side navigation. Fall back to the Auth server
  // before treating the user as signed out; otherwise a valid client session
  // is incorrectly redirected to /sign-in when opening a dashboard section.
  const userId = claimsResult.data?.claims?.sub ?? (await supabase.auth.getUser()).data.user?.id
  if (request.nextUrl.pathname.startsWith('/dashboard')) {
    if (!userId) return redirect('/sign-in')
    const [{ data: profile, error: profileError }, { data: userRole, error: roleError }, { data: memberships, error: membershipError }] = await Promise.all([
      supabase.from('profiles').select('status').eq('id', userId).maybeSingle(),
      supabase.from('user_roles').select('role_id,is_active').eq('user_id', userId).maybeSingle(),
      supabase.from('client_memberships').select('client_id,membership_status').eq('user_id', userId),
    ])
    if (profileError) return redirect('/auth-error?reason=profile')
    if (!profile) return redirect('/access-pending?reason=profile')
    if (profile.status !== 'active') return redirect('/access-denied?reason=profile-inactive')
    if (roleError) return redirect('/auth-error?reason=role')
    if (!userRole?.is_active) return redirect('/access-denied?reason=missing-role')
    if (membershipError) return redirect('/auth-error?reason=membership')
    const activeMemberships = (memberships ?? []).filter((membership) => membership.membership_status === 'active')
    if (!activeMemberships.length) return redirect('/access-pending?reason=client-assignment')
    if (activeMemberships.length > 1) return redirect('/access-pending?reason=multiple-client-assignments')
    const [{ data: role, error: roleLookupError }, { data: accounts, error: accountError }] = await Promise.all([
      supabase.from('roles').select('role_code').eq('id', userRole.role_id).maybeSingle(),
      supabase.from('client_accounts').select('id,status').in('id', activeMemberships.map((membership) => membership.client_id)),
    ])
    if (roleLookupError) return redirect('/auth-error?reason=role')
    if (role?.role_code !== 'client_user') return redirect('/access-denied?reason=missing-role')
    if (accountError) return redirect('/auth-error?reason=client-account')
    // on_hold is the expected pre-KYC state. It must not block the client from
    // reaching the workspace and submitting KYC; only disabled accounts are
    // denied here. Booking remains gated by the approved KYC status.
    const assigned = activeMemberships.some((membership) => accounts?.some((account) => account.id === membership.client_id && account.status !== 'disabled'))
    if (!assigned) return redirect('/access-pending?reason=client-assignment')
  }
  return response
}
