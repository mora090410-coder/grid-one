# GridOne Architecture

This file describes the current production architecture, not an immutable topology or component vocabulary. Explore alternative seams, materials, and mechanisms when they improve the user outcome or maintainability. Adopt them only within approved scope with coordinated contracts/tests, reversible implementation, and relevant verification. Unchanged surfaces retain the coherent current token system. Browser/server credential isolation, owner/public/family privacy, payment boundaries, score authority, and data integrity remain binding.

## Topology

- **Frontend:** React 19 + TypeScript + Vite, built to `dist/` and served as a SPA by **Cloudflare Pages** (`wrangler.toml`, `pages_build_output_dir = "dist"`).
- **API:** **Cloudflare Pages Functions** under `functions/api/`. One file, one edge handler.
- **Scheduled work:** two **Cloudflare Workers** in `workers/`, each on a one-minute cron:
  - `workers/score-refresh-scheduler.ts` (`wrangler.score-scheduler.toml`) calls `POST /api/scores/refresh`.
  - `workers/notification-retry-scheduler.ts` (`wrangler.retry-scheduler.toml`) calls `POST /api/notifications/retry`.
  Each Worker has its own independent encrypted `CRON_SECRET`. Pages validates the score Worker against `SCORE_CRON_SECRET` and the notification Worker against `CRON_SECRET`; neither endpoint accepts the other credential. The endpoints do the work, the workers only wake them.
- **Data:** Supabase Postgres with Row Level Security. Schema and policies live in `supabase/migrations/` (`000`–`048`; `004` was deliberately removed, see `tests/fixtures/migrationSequence.ts`). 033/034 add privacy-limited client events and retention; 035 hardens score/rename/function authority, 036 restricts organizer column/table grants, 037 rejects seller-name occupancy collisions, and 038 adds direct Organization purchase and single-use verified Game Day credit. 039/040 repair scoped family seller workflows. Hosted history already includes 041 nullable game drafts, 042 unified participant links, 043 atomic square mutations and 044 allowance-gate removal. Preserve their exact contents and use only new migration numbers for reviewed forward changes. Repository inventory alone is not evidence of hosted definitions or grants. Forward candidate migrations 045–048 protect free publication, kickoff rename, scoped family and seller operations, and direct contest creation; 048 requires the updated Pages route first. The browser client is `services/supabase.ts`.
- **Historical billing:** Checkout creation is retired (HTTP 410). The Stripe webhook and historical financial records remain for reconciliation only. No square money flows through GridOne.
- **NFL schedule and live score:** ESPN, server-side only, through `functions/_lib/espnNfl.ts`. `functions/api/nfl/games.ts` lists scheduled games; `functions/api/scores/refresh.ts` fetches the live scoreboard **once per cron tick for the whole slate** and promotes canonical snapshots.
- **Paper-board import:** Gemini OCR runs only inside `functions/api/boards/scan.ts`. It never runs in the browser.
- **Email:** Resend, server-side, from the notification endpoints.

## Routes

`App.tsx` owns every route with `react-router-dom` v7.

| Path | Element |
|---|---|
| `/` | `src/features/homepage/Homepage` (lazy). With `?poolId=` it renders `BoardView` instead. |
| `/demo` | `BoardView` in demo mode |
| `/b/:shareCode` | `BoardView` — the public viewer link |
| `/p/:poolId` | `GuestPoolPage` — guest claim page for a public invite |
| `/boards/:boardId` | `BoardView` behind `RequireAuth` — the organizer workspace |
| `/family` | Scoped private family editor; fragment credential, no organizer account |
| `/s/:code` | Public seller link: pick a seller's unsold squares and claim them by name; no account |
| `/login` | `pages/Login` |
| `/forgot-password` | `pages/ForgotPassword` — asks Supabase to email a reset link; the confirmation does not say whether the account exists |
| `/reset-password` | `pages/ResetPassword` — handles the recovery redirect and sets a new password |
| `/dashboard` | `pages/Dashboard` behind `RequireAuth` |
| `/create` | Public `pages/CreateContest` preview; API creation remains authenticated |
| `/paid` | Retired checkout return; redirects to `/dashboard` (sign-in required) |
| `/articles`, `/articles/:slug` (12 guides) | `pages/*` (lazy) |
| `/privacy`, `/terms` | `pages/Privacy`, `pages/Terms` |
| `*` | `pages/NotFound` |

## Loading

Every route in `App.tsx` is a lazy chunk. At boot `App.tsx` starts the current route's chunk (and the organizer workspace on `/boards/*`). `AuthProvider` renders routes immediately and runs the sign-in check in the background, loading the Supabase client with a dynamic import, so the homepage and articles paint without the Supabase chunk (it is not modulepreloaded). Anything that depends on the user waits on `useAuth().loading`: `RequireAuth`, `Login`, `CreateContest`, and `BoardView`'s organizer routes show the full-screen loader, and `SiteHeader` holds its auth slot invisible at the signed-out link's size until the check settles. Inside `BoardView`, the organizer workspace, the seller sale view and the QR share sheet load on demand; Find my squares stays eager so it can return focus in the same tick. `public/_headers` caches content-hashed `/assets/*` for a year.

## Frontend structure

### `src/design/` — the design system

- `tokens.css` is the single source of current production token truth: the maintained palette, plus semantic tokens that flip on `[data-base="dark"]` (viewer, homepage, site) and `[data-base="cream"]` (organizer). Keep its normative values until a replacement is intentionally adopted.
- `src/index.css` re-exposes those variables to Tailwind v4 through `@theme inline`, and holds the deliberately unlayered cascade guards (button fill re-assertion, focus rule, dialog and organizer-header elevation, square board corners).
- `Base.tsx` sets `data-base` and the page ground.
- `primitives/`: `Glass`, `Sheet`, `Capsule`, `Numeral`, `Eyebrow`, `Grain`, `ContextNotch`, and `motion.ts`. `Island`, `Ring`, `SectionTone` and `Spotlight` are kept and tested but no shipped surface renders them today; (durations, easings, `useReducedMotion()`). These are current shared building blocks, not a requirement to reproduce Broadcast Glass in every proposal.
- Mapping reference: `docs/DESIGN_TOKENS.md`. Normative current-implementation meaning and intentional adoption contract: root `DESIGN.md`.

### `src/features/` — the shipped surfaces

- `homepage/` — `Homepage.tsx` composes `CinematicHomepage`, `CompactWorkflow`, `PriceAndClose`, and `Footer`. The 3D board scene is imported after idle; static sample inspection remains usable without WebGL. `pricing.ts` defines the single free public offer used by the landing page and SEO metadata. Sample data and historical design-test fixtures are separate from production boards.
- `viewer/` — composed by `shell/ViewerShell.tsx`: `shell/ViewerIsland`, `score/ScoreInstrument`, `identity/FindSquaresEntry`, `personal/YourSquaresSummary`, `scenarios/ScenarioDisclosure`, `notifications/WinnerEmailDisclosure`, `details/BoardDetailsDisclosure`, `board/ViewerBoardGrid`. Pure logic sits beside each: `viewerScoreModel`, `scenarioModel` (including `currentSquareIndex`, the one current-square rule), `milestoneViewModel`, `boardGridModel`. `identity/viewerIdentityModel.ts` owns the saved Find my squares selection: `BoardView` restores and saves it through the model under `gridone:find-squares:<SHARECODE>` as `version: 2` (`participantId` plus `displayName`; `participantId` is null for boards without participants or a display name two participants share). A `version: 1` display-name selection is migrated on read, and the seller claim page writes the same version 2 shape.
- `organizer/` — `workspace/OrganizerWorkspace.tsx` composes `WorkspaceHeader`, `OrganizerIsland`, `BoardEditor`, `RangeAssignBar`, `SquareSheet`, `DrawControl`, `ReconcileCard`, `PayoutRulesCard`, `BoardToolsCard`, the `PreviewSheet` → `PublishSheet` → `PublishedSheet` sequence, and `gameday/` (`SharePanel`, `ScoreAuthorityCard`, `CorrectionsCard`, `DeliveryIssuesCard`, `FinalRecordCard`). Behavior lives in `lifecycle/organizerLifecycle.ts`, `lifecycle/workspaceGates.ts` (blocker copy, draw/publish gates, next step), `workspace/workspaceBoardModel.ts` (square, range, availability and draw rules), `game-day/useGameDayScoring.ts`, `workspace/usePayoutDraft.ts`, `draft/draftSaveModel.ts`, `game-day/manualScoringModel.ts`, and the workspace's own `useWorkspaceDraft`, `selection`, `secureDraw`, `publishBoard`, `applyScheduledGame`, `entryMetaService`, `renamePublishedSquare`.
- `site/` — the chrome shared by every non-product route: `SiteHeader`, `SiteFooter`, `SitePage`, `ArticleShell`.
- `instrumentation/` — `eventSchema.ts` (the closed event union), `clientEvents.ts` (validating recorder) and `track.ts` (fire-and-forget `sendBeacon`/keepalive delivery to `POST /api/events`; production builds only, skipped under Do Not Track or Global Privacy Control, same-tick duplicates dropped). Wired: homepage CTAs, Find my squares open/resolved/no-match, winner-email form shown, publish/share completion (`publishBoard.ts`, `usePoolData.shareBoard`), copy-link `clipboard_denied`, and `image_export_failed` in `utils/boardImage.ts`.

### Shared app code

- `pages/` — route-level orchestration only.
- `components/` — `BoardView` (the viewer/organizer host), auth guards, error boundary, loading.
- `hooks/` — `usePoolData` (board read/write; every revision-carrying write runs through one queue, and a load older than an acknowledged save is dropped), `useContestEntries` (private notes; `background` reloads never lock the editor), `useLiveScoring` (score polling and freshness; one read at a time, newest answer wins), `useBoardActions` (publish/join), `useAuth`.
- `services/` — `supabase.ts`, `scoreService.ts`, `stripe.ts`, `boardImportService.ts`. Feature services (`src/features/*/services`, `entryMetaService`, `publishBoard`, `sellerLinkService`, and others) also call `/api` directly; there is no single browser API client yet.
- `utils/` — pure logic with unit tests, shared by browser and server: winner logic, quarter axes, board validation, `scheduledGame.ts` (away team = side axis, home = top), retry/backoff, board image.
- `context/AuthContext` — Supabase session; `loading` stays true until the first sign-in check settles.

## SEO prerender

`seo/publicRouteMetadata.ts` declares the metadata for every public route. `build/staticSeoPages.ts` runs as a Vite `closeBundle` plugin and writes a static HTML file per route into `dist/`, injecting the title, canonical URL, robots directive, Open Graph tags, and JSON-LD between the `gridone:seo` markers. `tests/staticSeo.test.ts` keeps the route table, `public/sitemap.xml`, and `App.tsx` in agreement.

## Auth

1. The organizer authenticates with Supabase Auth.
2. The JWT lives in the browser session.
3. The browser sends `Authorization: Bearer <token>` to Pages Functions.
4. Functions resolve identity with `supabase.auth.getUser(token)`.
5. RLS decides everything else — client and server alike.
6. A signed-out visitor who starts a board is sent to `/login`; the draft is held in `sessionStorage` and adopted after sign-in.

Viewers never authenticate. A published board is readable through its share code and nothing more.

## API surface

Shared handler plumbing lives in `functions/_lib/http.ts` (clients, `requireUser` — 401 only for a rejected token, 503 when the auth service cannot answer — bounded `readJsonObject`, id checks, masked 500s, `currentSeason`) and `functions/_lib/crypto.ts`. Unsubscribe tokens are signed and verified by one implementation in `_lib/winnerNotifications.ts`.

```
functions/api/events.ts                                 client events → service-only `client_events` (033), kept 13 months (034, pruned hourly by the retry cron); 2 KB, same schema, 204/400/413/503
functions/api/health.ts
functions/api/pools.ts                                  create
functions/api/pools/[id].ts                             read / update
functions/api/pools/[id]/publish.ts                     lock numbers; requires the organizer's revision
functions/api/pools/[id]/share.ts                       pre-game sharing
functions/api/pools/[id]/score.ts                       viewer score projection
functions/api/pools/[id]/score/manual.ts                organizer manual authority
functions/api/pools/[id]/open-squares.ts
functions/api/pools/[id]/milestones/[milestone]/correct.ts
functions/api/pools/[id]/family.ts                      family access (organizer)
functions/api/pools/[id]/seller-links.ts                seller links (organizer)
functions/api/pools/[id]/guest.ts, guest-state.ts, invites.ts   guest invites
functions/api/pools/activate.ts                         410 tombstone
functions/api/family.ts                                 family editor (bearer capability)
functions/api/family/guest-link.ts
functions/api/sellers/[code].ts                         seller link read / claim
functions/api/scores/refresh.ts                         cron-driven slate refresh
functions/api/nfl/games.ts                              scheduled-game picker
functions/api/boards/scan.ts                            paper-board OCR
functions/api/boards/[shareCode]/subscribe.ts           winner-email opt-in
functions/api/notifications/verify.ts
functions/api/notifications/unsubscribe.ts
functions/api/notifications/retry.ts                    cron-driven delivery retry
functions/api/billing/status.ts
functions/api/stripe/create-checkout-session.ts
functions/api/stripe/webhook.ts
```

## Security boundaries

- Browser and server are separate security boundaries. Service-role, Stripe secret, Gemini, email, and cron secrets exist only in Pages Functions and Workers.
- Email links are scanner-safe: a GET of `/api/notifications/verify` or `/unsubscribe` only renders a no-store, no-referrer, noindex confirmation form; the state change happens on POST (the form button, or RFC 8058 one-click via the `List-Unsubscribe`/`List-Unsubscribe-Post` headers on winner emails).
- Every contest table is under RLS; the anon key alone grants nothing an unauthenticated viewer should not see.
- Manual score authority is canonical until the organizer returns to automatic. A late or stale automatic result can never overwrite manual or newer state (`014_score_promotion_ordering.sql`).
- Publication is atomic (`010_atomic_board_publish.sql`); so is manual scoring (`011_atomic_manual_scoring.sql`). `POST /api/pools/:id/publish` requires the integer `revision` the organizer last loaded or saved and answers `409 REVISION_CONFLICT` (with `currentRevision`) when a family, guest, or seller-link edit moved the board past it, so publication never locks names the organizer has not seen; the workspace then offers `Reload latest board`.
- Network calls that matter use the retry utility in `utils/retry.ts` with explicit non-retry conditions. Schedule failures keep the organizer in the picker with a retry; score failures keep the last accepted snapshot and the manual path open.

## Engineering rules

- Feature-local first: components, hooks, models, and services live next to the surface that uses them. A primitive is promoted to `src/design/primitives/` only when two real features share the behavior.
- No UI logic in API handlers. No SDK side effects outside `services/`. Pure calculations in `*Model.ts` or `utils/`, with unit tests.
- Every new network call declares its retry policy and its non-retry conditions.
- Typed interfaces, not ad hoc object shapes.


## Pre-game sharing (September 4)

`026_pregame_sharing.sql` originally added explicit `contests.shared_at` and legacy commercial activation. The free lifecycle uses the guarded service-only `gridone_share_free_board` and `gridone_publish_free_board` RPCs in forward migration 045; do not confuse them with hosted 041 (nullable game drafts). Publishing locks numbers; free publication leaves historical commercial records intact. Scoring eligibility follows canonical published status and game timing, not payment. The final snapshot lookup takes precedence over the selling projection at the same share code.

`POST /api/pools/:id/share` requires verified organizer identity and current revision. `functions/_lib/pregameBoard.ts` validates exactly 100 buyer cells/public allocation labels and constructs the narrow selling payload. It never projects private metadata, draft numbers, scoring or contact information. `BoardData.allocationLabels` is explicit public data independent of private entry metadata. `usePoolData` tracks sharing separately and retains visible data during background refresh. `SalesBoardViewer` owns selling presentation; `ViewerShell` retains finalized game-day behavior.

## Simpler board setup and family collaboration

`src/features/organizer/create/createDraft.ts` validates a bounded 24-hour session preview and adopts it after auth; `boardTemplateModel.ts` whitelists reusable setup. The public create route never writes anonymously.

`BoardData.participation` and `availability` are explicit public fields. Server and migration 027 validate shape and bounds; the sales projection remains an allowlist. Neither names nor payment notes imply availability.

`POST /api/pools/:id/seller-links` verifies the organizer and creates one active link per seller (`sync`) or replaces one (`rotate`). `GET /api/sellers/:code` and `POST /api/sellers/:code` read a seller's squares and claim unsold ones by name through service-only `gridone_seller_link` (migration `031_seller_links.sql`). The RPC locks the contest row, rechecks shared/lock state, seller scope (current `allocationLabels`), and that each square still shows the seller's name, then writes names and an audit event. `seller_links` has RLS enabled and no anon/authenticated grants.

Migration 037 adds a normalized same-label rejection without replacing that occupancy model or quarter-axis support. Claim POSTs first use `gridone_guest_rate_limit` with HMAC keys from the existing server-only `GUEST_INVITE_SECRET`; no raw IP is stored in the buckets or analytics. The handler fails closed if configuration or checks fail. Fixed-minute limits are 20 requests per source IP and 30 per seller link, not human identity quotas. Edge header trust must be checked on the deployed route. Owner recovery uses the existing revision-checked draft-save path after reloading; do not reset whole boards or private payment records to recover a claim.

`POST /api/pools/:id/family` verifies the organizer and issues, revokes, or reassigns scoped family access. `POST /api/family` accepts a family bearer token, hashes it with SHA-256 and invokes service-only `gridone_family_access`. The private table has RLS enabled and no anon/authenticated grants. The RPC serializes on the contest row before checking credential, revision and cell scope. Tokens are randomly generated 256-bit values in URL fragments; they are never stored plaintext, included in public payloads, or sent in referrers. Mutating POST requests are never automatically retried. A conflict preserves UI edits until deliberate reload.

Migration `027_family_access.sql` is additive and must be installed before releasing these controls. Rollback revokes active family links while retaining all edited names and history; do not drop the data or break existing public share links.

`POST /api/family/guest-link` accepts only `read` or `create` with the private family bearer capability. The server resolves board identity, enforces the guest rollout gate and keyed per-IP/per-capability rate limits, then calls the service-only `gridone_family_guest_link` RPC from migration `030_family_guest_links.sql`. Under the board lock, the RPC rechecks the current capability and derives exact assignment scope. Existing matching public invites retain organizer settings; disabled, expired or mismatched scopes cannot be bypassed. The response projects saved availability counts and a signed public URL only for active links. No names, availability or payment metadata are changed. The family UI keeps draft editing separate from link reads and refreshes its complete saved record after an explicit successful create while editing is disabled; it never advances a revision while retaining older saved names.


## Organizer Payments and adaptive island

`src/features/organizer/payments/paymentModel.ts` groups private statuses by responsible allocation and derives filtered square lists. `PaymentsPanel` owns search and explicit selection in the existing Sheet. `entryMetaService.savePaymentStatuses` sends only identity keys and `paid_status` in one owner-RLS upsert, then verifies the returned receipt. It neither writes public board state nor replaces seller/contact fields.

The organizer uses a feature-local island with `organizerIslandModel` and token-based CSS, leaving the shared viewer island unchanged. `OrganizerWorkspace` coordinates payment writes, save/failure state, sheet and board focus, and existing lifecycle actions. No database migration or public payload field is added.


## Guest invites (local implementation; default off, legacy)

> **Superseded 2026-09-23 by Seller links.** Organizers and families no longer create these links in the app. Links already posted still open at `/p/...` and keep working until the numbers lock; the tables, endpoints and occupancy guards below stay in place so nothing already claimed is lost.

`/p/:poolId?invite=<signed token>` is a separate anonymous guest route. On load it retains the invitation capability in browser storage and removes the query from browser history. `/dev/guest-invites` is an injected, in-memory prototype excluded from production builds. `src/features/guest/` owns the UI, transport, credential storage and invalidation hook. The organizer's Guest claim links card is separate from private Family access.

Cloudflare handlers expose `POST /api/pools/:id/guest`, owner-only `GET/POST /api/pools/:id/invites`, and public occupancy `GET /api/pools/:id/guest-state`. `functions/_lib/guestInvites.ts` validates an exact server-side board allowlist, signed invitation versions, verified owner identity, bounded request bodies, anonymous capabilities and generic payment URLs. Response projections are explicit; no credential or payment instruction appears in public state or broadcasts. Secrets remain server-side. Mutation and recovery requests have separate persistent rate limits.

Migration `029_guest_invites.sql` adds private RLS tables for invitations, claim groups, holds, claims, and rate buckets. A service-only RPC serializes on the canonical contest row and enforces lifecycle, revision, scope, current availability, holds and credentials. A unique active-claim index prevents duplicate occupation. Relational triggers protect guest occupancy from existing owner/family writers and preserve the published correction contract. Invite regeneration rotates the public invitation version while retaining claim history and quota identity. Claim-code rotation revokes the previous code and browser session.

Supabase database broadcasts on `pool:<board UUID>` carry only event/revision invalidation, never authoritative state. Clients refetch an authenticated or public projection, coalesce events and poll at 15 seconds while visible; disconnection is labelled. Correctness uses server deadlines and row locks, independent of socket timing. Hosted broadcast transport and target latency require separate pre-release verification.
