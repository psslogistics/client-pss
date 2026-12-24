# Client regression candidate — 24 December 2026

This is an isolated Client-only source candidate based on deployed Client
`925482b166d23679758cb275776e5830abce9d4a`; its Worker contract was inspected
at `f485a65c5d376be665fa743edbc1367a008021ca`. No new pricing, rates, payment,
wallet, booking or database writes are introduced by this Client patch.

## Confirmed defects and correction

- Proxy/HTML or malformed HTTP 200 could be cached as a successful JSON
  register, or cause a user-facing mutation to report success despite no
  authoritative acknowledgement. Require the existing Worker `ok: true`
  JSON contract. Unknown mutations tell users to inspect the existing record
  before retrying. Existing 202 pending acknowledgements still pass through.
- Fetch HeadersInit tuples/Headers instances lost caller metadata, and plain
  object Authorization fields could replace the authenticated token. Normalize
  the headers and pin the authenticated token and original idempotency key.
- File downloads could retry a 401 with another signed-in user's token, accept
  non-document HTML/JSON or empty bodies, and time out only through headers.
  Pin account across refresh and completion; keep timeout through body; reject
  non-document responses and local expired sessions consistently.
- Rate Check could relabel a quote from another provider account as the
  selected courier, or silently display a price when underlying availability
  was not confirmed. Verify exact account ID and surface a generic rate-only
  warning. No tariff changes or raw provider detail exposure.
- Wallet/billing could show no records on missing payloads, inflate totals
  for duplicate rows, accept mixed accounts, or use cached results on explicit
  refresh. Validate register structure, pin account, fetch fresh data, suppress
  late responses, and prevent duplicate/misdirected statement exports.
- Recovery marker previously scoped to /reset-password could not be read by
  /api/auth handlers. Correct narrower shared API path; bind marker to verified
  sub/session_id and explicit expiry; mint only after successful recovery
  PKCE flow, passing exact sb_flow_id. Malformed/wrong-account responses fail,
  duplicate UI submissions blocked and uncertain completion not replayed.
- Settings no longer directly invokes Supabase Auth or the exposed
  complete_password_change RPC. Both settings password change and recovery
  now post from server routes to common Worker endpoint
  POST /v1/auth/password-change using the exact verified same-token session,
  expected user/session ID, and required:false. The Worker performs Auth
  mutation before any service-only profile completion. Browser never handles
  a service credential. Strict success/partial/unknown handling avoids
  claiming password update or rerunning an ambiguous operation.

## Dependency and release boundary

**Deploy common Worker support before this Client candidate.** Keep the
existing authenticated completion RPC until all three panels use the new
Worker contract and compatible live synthetic acceptance is verified. Apply
any reviewed database revocation as a distinct approved coordinated step.
Client forced-password guard is deliberately not enabled; current flagged
active clients must not be locked out by an unreviewed rollout.

The Client project does not have a server-only signing secret, so the
recovery marker is a short-lived, host-only, HttpOnly cookie bound to the
authenticated user/session; it is not a cryptographically signed token and is
not claimed to be one. No credential is included in the marker. Auth via the
verified bearer and actual server-side password change is still required
independently. The recovery flow uses the locked Supabase SDK's existing
PKCE mechanism, no auth provider/SMTP changes.

## Isolated validation

Use the locked dependencies and a synthetic service configuration; never
point test fixtures at live Auth or dispatch systems. The complete Node
test suite passed 72/72. Existing and new actual React component scenarios
passed 22/22 (5 support, 5 reset, 4 settings, 4 quote, 4 finance). Next 16.4.5
Webpack production build, TypeScript and 39/39 static/router generation
passed. Component acceptance uses test-only React 19.2.8 matching the
locked renderer build; no package manifest/lock or production dependencies
were changed. To run the actual component acceptance scripts, install
react-test-renderer@19.2.8 and matching react-is@19.2.8 in the isolated
test dependency tree only, then run node --experimental-strip-types on each
tools/*component-acceptance.mjs.

No live password update, email, customer booking, rate, API key, wallet or
shipment data change was attempted. Actual Supabase recovery mail delivery,
Worker migration + acceptance, provider booking and real document retrieval
remain live verification steps requiring the approved rollout and appropriate
test accounts.
