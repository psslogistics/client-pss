# Client production-readiness (reel 16)

Candidate from aa68b0ef29c2ea7c371793abd3e27785e71b8cfd; local synthetic staging only.
No pricing/tariff, finance, API permissions, auth policy, carrier or production database changed.

| Prompt | Client disposition |
|---|---|
| CDN | Next/Vercel managed static assets; private API data remains no-store. Production CDN configuration verified by release owner, not changed here. |
| Database indexes | Worker/database-owned, not a Client browser responsibility. |
| Split by page | Existing Next route chunks and lazy dashboard modules; pdf-lib dynamically loaded only for PDF inspection/composition/merge. Actual PDF suites protect output. |
| Connection pooling | Worker/database-owned; browser does not open direct database connections. |
| Dark mode | Existing preference/OS fallback, now works with blocked localStorage; no auth color/style overhaul. |
| Toast messages | Error assertive, warning/error persistent, success/info timed, hover/focus pauses, callback changes no longer extend time. Operations verified vs uncertain state differentiated. |
| Form errors | Warehouse name/address/PIN field errors, duplicate submit suppression and preserved rejected draft. Removed unsupported company/email/default fields that were silently discarded; India country remains visible. |
| Undo | Local rate preview box-group removal only; restores exact dimensions/order, invalidates quotes, requires explicit recalculation. No undo for financial, booking or server-side operations. |
| Two-factor login | Separate security work, no auth changes in this batch. |
| RLS | Backend/Supabase policies and Worker RBAC owned separately; prior account isolation remains intact. |
| Webhook signatures | Worker-owned; no browser-side secret or signature logic. |
| Dependency updates | Existing approved dependency baseline; no package changes. |
| Error tracking | Redacted local/browser diagnostics with numeric Next digest or random reference, deduplication and truthful UI. No remote error service or claim of centralized collection. |
| Feature flags | NEXT_PUBLIC_CLIENT_RATE_DRAFT_UNDO=false disables local undo at build time. It cannot grant access or change API/finance behavior. |
| Health checks | Existing public liveness/redirect smoke and Worker health; no additional unauthenticated database endpoint. |
| Staging | Isolated local clone, synthetic fixtures only. No hosted staging or paid service. |

Release prerequisite: verify candidate with the exact integrated Worker release and authenticated UI after the approved release. Browser error references without a Next digest are local diagnostic identifiers, not server trace IDs.
