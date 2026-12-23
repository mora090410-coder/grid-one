# Launch-readiness remediation candidate

Based on Anthony's approved Gemini launch-readiness review, verified against main
`ab0ba66109e59d97f4d3d4a5ec7c2a4ab1e7f365`. This is a release candidate,
not a claim that production is ready or that a hosted migration ran.

## Changes

- Free publication: guarded service-role share/publish RPCs in 045, with no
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
  and preclaim information. Preserve deployed permanent family links and add scoped expiry status, locked public destination, and atomic availability in 047.
- Viewer/homepage: selected buyer on handoff, OPEN and score scenario details,
  next-score highlights, mobile reading order, sample navigation and coordinate
  labels, contrast and text reflow improvements. Existing cinematic and personal
  square sharing retained.

## Release sequence and evidence

The original audit was based on repository migrations 000–040. A verified
read-only hosted ledger inspection on December 22 found four migrations already
applied on November 29 that were missing from Git. The exact SQL is restored,
not replayed. See [hosted migration reconciliation](hosted-migration-reconciliation.md)
for the filename-to-hosted-version mapping and rollout order.

1. CI must apply the full 48-file chain (000–048, intentional 004 gap) to
   disposable Postgres and run all current and historical integration contracts.
   The historical paid-era fixtures remain explicitly pinned to their original
   schema where appropriate; current free behavior has its own regression suite.
2. Recheck the live schema/grants and separately authorize forward migrations
   045–047 only. 045 protects free publication and OPEN outcomes; 046 freezes
   public-name edits at kickoff; 047 restores scoped family and seller link
   boundaries, availability and private note protections without rotating
   existing links. Keep existing Pages API signatures during cutover.
3. Deploy the exact vetted Pages build. Verify service-only organizer creation,
   free share/publish, family/buyer links, and actual response headers.
4. Apply 048 separately only after updated creation works; it revokes direct
   authenticated INSERT. A rollback to a build that depends on client INSERT
   would require separately reviewed restoration of the old grant.
5. Verify configured rate-secret availability server-side without printing
   secrets. Real scoring scheduler health, winner-email delivery, native phone
   sharing and repeat free publication remain live acceptance checks. A mocked
   browser or passing CI cannot establish these production outcomes.

Local real PostgreSQL 17.12 single-user mode successfully applied the reconciled
48-file chain and ran synthetic free publication, historical record preservation,
quarter/family projection, capability scope, kickoff and withdrawn-snapshot
checks. This environment cannot start Docker or open a Postgres server socket;
no claim of full integration/concurrency coverage is made from these runs.

CI now runs database integration separately from the UI job so a failed browser assertion cannot silently skip the database safety gate. Both must pass.

The first candidate CI stopped on a guest page window-focus race in the regression
test; the effect-registration synchronization was fixed without weakening its
stale-read assertion. Mobile allocation was also corrected so the sticky editor
cannot cover selectable squares on narrow screens. The 09b3273 CI passed 1,410 unit tests and 242 of 243 compiled browser tests; the remaining browser assertion described the old mobile list-before-grid hierarchy. The updated regression requires the board first and the selected square immediately below it. Retired checkout UI/client
service and obsolete prototype/plans were removed, while historic webhook,
financial records, retired HTTP status behavior, and active guest links remain.

Remaining verification: exact-head CI, authorized release, and real production
workflow. The 564 kB three.js scene remains idle-loaded so the cinematic hero is
retained. Full theme consolidation, provider-side account enumeration configuration,
and additional cold-load optimization are not asserted as finished; address on
measured evidence without removing working experience or weakening tests.

## Dependency security follow-through

The independent database job passed the actual concurrent checkout and free-board safety cases; its one remaining assertion expected the obsolete trigger-level error, whereas migration 048 correctly denies authenticated INSERT before the trigger. The test now asserts both layers separately in disposable transactions without restoring any production grants. Registry-verified updates to React Router 7.18.5, Vite 6.4.6, Wrangler 4.177.0, design.md 0.5.0 and compatible transitive versions reduce the lockfile audit to zero known advisories at the time of the local npm audit. CI also audits dependencies at high or critical severity before typechecking/building; this is a dependency check, not a claim that the deployed application is vulnerability-free.
