# Client production-readiness audit (25 December 2026)
Baseline production Client commit: 2f7113a802c78edf5ae7517f8a762c5609689e85. This is a local-only release candidate; no production records, account keys, rates, or configuration were changed.

| Requested theme | Evidence / disposition |
|---|---|
| 1. Caching | Implemented short-lived bounded in-memory reference data only (3 approved endpoints, 15-second TTL, 64 entries/2 MB, 250 KB per entry); concurrent ordinary reads coalesced, authenticated HTTP no-store, old session-storage payloads purged. Fresh finance, shipment, report and dashboard response required. No Redis bill or shared sensitive cache. |
| 2. Debounce search | Global search now 300ms server-backed client-register query; tracking search remains 250ms and uses literal scoped register search. Abort superseded network requests; no stale results or false no-match on failures. |
| 3–4. Lazy images / WebP | Existing Next Image with explicit aspect dimensions, non-priority default lazy loading, and sign-in hero WebP (129,956 bytes vs unused 1,977,615-byte PNG). No additional image library/assets required. |
| 5. API pagination | Existing shipment register and support pagination; new explicit 50-row client notification pages with coverage and partial-state label. Global search returns up to 12 matches, requires refinement beyond scope. |
| 6. N+1 | Existing dashboard summary batches operational reads; global search now one server-filtered page rather than downloading recent rows, tracking list uses compact register and selected detail only. New additive Worker unread-count endpoint replaces polling full notification records. |
| 7. Brotli | Existing Next server gzip default; deployment platform edge compression belongs to Vercel/Cloudflare. No manual compression or unsafe auth-response caching. Must verify negotiated production encoding separately. |
| 8. Skeleton | Existing shared SkeletonTable, SkeletonSplitPane and dashboard loading placeholders; tracking query wrapper adds actual Suspense skeleton. |
| 9. Optimistic UI | Do not show successful financial, booking or notification mutations until acknowledgements. Notification buttons indicate saving; exact confirmed rows update and failed rows remain retryable. |
| 10–13. Layout, responsive, empty, transitions | Existing image dimensions, min-height placeholders, responsive layouts/mobile sidebar and reduced-motion CSS; corrected no-match versus search error, count scope, tracking deep-link navigation and pagination states. No unnecessary animation changes. |
| 14. Password hashing | Managed by Supabase Auth; no application plaintext storage or redundant client-side hashing. Provider-specific Argon2id migration is not applicable absent a verified managed Auth provider feature. |
| 15–16. Server keys and RBAC | Client public publishable key is not privileged; server-side claims/profile role/single active membership guard and Worker authorization retained. No tariff/credential changes. |
| 17–19. SQL injection / rate limiting / cookies | Worker literal bounded search and parameter binding existing; rate limiting and session enforcement Worker-side. Secure cookie review isolated separately (not secretly enabled in this batch). |
| 20–24. Scaling / queues / stateless / load balancing / breaker | Managed Vercel/Workers platform; no frontend load balancer, queue or Redis provisioning. Do not introduce costs or retry unsafe business operations. Provider circuit/queue governance is Worker-side. |
| 25. Idempotency | Existing stable mutation retry key across same-actor token refresh, new notification per-record idempotency retry retained until exact acknowledgement. |
| 26. Backups | Client code in Git; business-data recovery/isolated real restore remains PSS owner/backend acceptance item, no browser storage used as backup. |
| 27–28. Logging / tracing | Existing stable user-safe errors and request IDs; no client secrets/PII logging. OpenTelemetry, sampled provider telemetry and cost configuration are backend/platform tasks. |
| 29. Timeouts | Existing 15s read/45s mutation/file/label deadlines; now caller AbortSignal actually propagated for obsolete page/search requests. Body consumption deadline retained. |
| 30. Integration tests | 87 Node test cases passing, including 6 additional tests for search/cache/cancellation and notification integrity; three real React renderer workflows passing (search, notifications, tracking exact URL). Notification settings contract nine checks. Existing release tests repeated. |
| 31–32. Rollbacks / p95 | Commit exact isolated change + preserved live base for rollback; production release / p95 measurement belongs to root/backend operator, cannot claim from local synthetic test. |

Rollout dependency: Worker first with additive /v1/notifications?view=unread_count response {ok:true,data:{unread_notification_count:number}}. Client compatible with legacy array response (recent count only). Never introduce a shared cross-tenant cache. No provider calls in synthetic tests.

Verification: actual Next production build with Webpack (dependency junction does not support Turbopack resolution) completed 39/39 routes with synthetic loopback service URLs. TypeScript and changed-file ESLint with no errors; one pre-existing tracking refresh effect dependency warning remains. All business mutations and authentication tests used synthetic data only.

