# Public copy rehearsal

Before promoting a release, use a disposable no-money board in preview. Keep QA labels in this checklist, not the board title, player names shown to the public (use fictional names), messages, or link preview. Use a separate signed-out browser context for family and buyer checks; organizer sign-in can show controls buyers don't see.

| Open as | Simulation | Pass condition |
|---|---|---|
| First-time visitor | Homepage, demo, sign-in, new-board preview | No internal labels. Demo is recognizable as an example. |
| Organizer | Create, save, assign, share, then publish a disposable board | The link opens what the organizer intended. No test details in the title, share message, or link preview. |
| Family / buyer | Family manage link and separate buyer link before publish; claim a square as a fictional buyer | Each link explains only the actions its recipient can take. No QA instructions or payment prompt on an unpriced board. |
| Signed-out buyer | Published board before kickoff, with no score and a kickoff that crosses midnight UTC | Correct local date and time on phone and desktop. Find my squares still works. No offline warning just because kickoff is in the future. |
| Signed-out buyer | Game in progress: fresh score, then stale score, then unavailable score | Fresh and last-known scores are distinguishable. Missing score shows one useful message, not fake digits or multiple diagnostics. |
| Signed-out buyer | Final with a named winner and an OPEN milestone, in both number modes | Results and digits match the right period. No debug notes or replay results represented as live. |

Save one phone (390px) and one desktop (1280px) capture for each changed public state. Review the top screen, the expanded score panel and the share sheet separately. Note which states were mocked, and verify the deployed public URL without relying on an organizer session. A browser simulation does not verify unattended production score updates or email delivery.

### Full browser gate

Run the full Chromium gate, not just the changed viewer. CI runs app journeys
against a compiled bundle with test-only auth settings to avoid dev-server reloads.
The browser-only harnesses and dev demo prototype still run on Vite dev as a separate
group; no scenarios are skipped.

```sh
VITE_SUPABASE_URL=https://gridone-test.supabase.invalid VITE_SUPABASE_ANON_KEY=playwright-test-anon-key npm run build
PLAYWRIGHT_BUILT_UI=1 npx playwright test --project=chromium --workers=2 --grep-invert @dev-harness
npx playwright test --project=chromium --workers=2 --grep @dev-harness
```
Publishing is free: verify an old exhausted allowance cannot block publish or trigger checkout,
and that a signed-in organizer opening a historical checkout URL lands on Your boards.
These checks use fixtures and do not mutate production. Live score acceptance is a separate step.
