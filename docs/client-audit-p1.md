# Client audit P1 checklist

Based on exact 967f2e66d71926956ec303f2b42c25cfd2b1f04f. Isolated synthetic candidate only. No pricing, wallet, carrier, database, secrets or API changes. No production push/deploy.

- Tracking: no hardcoded BTC or prepaid when unavailable. Recognized explicit shipment product/service/payment fields only; unrecognized or missing values show Service type unknown / Payment unknown. Existing normal Worker projection does not currently expose these fields; no inference from internal provider names/payload. Full identifiers wrap, including long unbroken values. Actual tracking pane four synthetic cases pass.
- Warehouse: explicit exact-name deletion confirmation; cancel sends zero calls. Exact encoded record ID, duplicate pending suppression, remove only confirmed response, no optimistic restore. Field errors are associated with inputs and first invalid field receives focus.
- Bulk booking: visible native, individually named per-row file input and focus indicator. Existing invoice validation, selection/version, actor guard and booking idempotency preserved; full prior nine bulk scenarios passed.
- Contrast: targeted semantic muted/error colors and auth pending/error instruction color. Actual compiled browser computed sample ratios light 6.37–6.94:1, dark 7.22–10.87:1, all 10 sampled pairs >=4.5:1. No claim of full WCAG compliance.
- Checks: 91/91 Node tests; 48 rendered scenarios (including tracking four and warehouse confirmation); all 16 contract suites against prior integrated Worker; TypeScript and 39/39 Next routes; actual local Next HTTP. Zero lint errors, 10 unchanged baseline shipmentBooking hook warnings verified against base.
- Deferred broader visual polish: finance mobile density, quote summary navigation, notification density, dialog library consolidation, decorative login refinements, and other signed-in full browser routes require separate design/QA. No paid/external service.

Release after exact candidate review, Worker compatibility checks and authenticated nonmutating smoke. Rollback restores previous 967f2e6 tree.
