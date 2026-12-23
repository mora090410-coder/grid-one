# Launch-readiness remediation candidate

Based on Anthony's approved Gemini launch-readiness review, verified against main
`ab0ba66109e59d97f4d3d4a5ec7c2a4ab1e7f365`. This is a release candidate,
not a claim that production is ready or that a hosted migration ran.

## Changes

- Free publication: guarded service-role share/publish RPCs in 041, with no
  commercial allowance or new billing records. Old financial records and
  historic service-only routines remain. Explicitly deny repeat publication
  and preserve locked numbers, published identity and OPEN outcomes.
- Security: verified organizer OCR, bounded and keyed rate limits on OCR,
  analytics and capability reads/mutations, verified upcoming game selection,
  service-owned contest creation, kickoff freeze on public name edits, request
  bounds, safer response and static headers, cache-key normalization,
  scanner-safe POST-only notification retry, neutral signup copy and redacted
  error diagnostics. No change to square-money handling.
- Organizer: visible context/primary controls, draft recovery, cross-tab signup
  handoff, in-dialog feedback, quarter tabs, mobile grid/range controls,
  accessible focus, and fewer hidden task contents. Private payment notes stay private.
- Family/seller/buyer: scoped release-to-sale, review and save against current
  revisions, clear buyer links and sold-out path, accurate claim availability
  and preclaim information. Family link expiry and locked public destination in 043.
- Viewer/homepage: selected buyer on handoff, OPEN and score scenario details,
  next-score highlights, mobile reading order, sample navigation and coordinate
  labels, contrast and text reflow improvements. Existing cinematic and personal
  square sharing retained.

## Release sequence and evidence

1. Use disposable Postgres 17 to verify all migrations and integration tests.
   Existing historical SQL is retained. The intentional 004 gap is unchanged.
2. Verify hosted schema separately, then apply migrations 041–043 in sequence
   only with production authorization. 041 creates the additive free RPCs; 042
   prevents new public name changes after kickoff; 043 extends scoped family reads.
3. Deploy the exact vetted Pages build. Verify the organizer creation endpoint
   uses the service role and that share/publish are free. Do not apply 044
   before the new backend is accepting verified owner creation.
4. Apply 044 separately after service creation is verified, to revoke direct
   authenticated INSERT. Verify no direct PostgREST creation and confirm normal
   creation works. Do not roll back to a build that depends on client INSERT
   without a reviewed recovery plan.
5. Verify configured rate-secret availability server-side; do not print secrets.
   Inspect actual Pages response headers and provider/network behavior on preview
   and, when approved, production. A static header file is not proof of the
   actual Function-generated response. Existing independent scoring scheduler,
   verified winner-email delivery, native phone sharing and second free publish
   in production remain live acceptance checks.

Local real PostgreSQL 17.12 single-user mode ran the full 44-migration chain
(000–044 with 004 omitted). Synthetic SQL verified two publications despite a
revoked/exhausted historic entitlement, 200 assignments, unchanged historic
paid/refunded/disputed records and an unrelated board, owner and revision
rejection, raw client grant denial, quarter-specific family read and locked
projection, invalid capability denial, kickoff rename freeze and withdrawn
snapshot protection. Server sockets are unavailable in this workspace; this is
not a real concurrent or Docker-integration receipt. The complete integration
suite, including concurrent publish cases, is required in GitHub CI.

Remaining verification: exact-head CI, real deployment headers and authorized
production workflow. The 564 kB three.js scene is already asynchronously loaded;
it was retained to preserve the cinematic hero. Full theme consolidation,
provider-side account enumeration settings, and additional cold-load
optimization are not claimed as finished; address on evidence, not by
removing working experience or weakening tests.
