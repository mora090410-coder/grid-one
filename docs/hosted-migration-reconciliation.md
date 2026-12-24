# Hosted migration reconciliation

The hosted Supabase migration ledger already contained the following migrations
before the launch-review branch. The three-digit prefixes are the repository's
historical fixture ordering convention; the hosted versions below must **not**
be applied again or treated as unapplied local migrations.

| Repository migration | Existing hosted version |
| --- | --- |
| 041_nullable_game_draft.sql | 20261129172102 |
| 042_unified_participant_links.sql | 20261129172259 |
| 043_atomic_square_mutations.sql | 20261129172415 |
| 044_remove_allowance_gates.sql | 20261129172647 |

Their SQL is restored verbatim from the hosted migration ledger. They permit
nullable pregame drafts, keep family access links permanent unless revoked or
explicitly expired, add atomic mutations, and retire the allowance gate. The
free-only lifecycle is already in production schema history, not a new billing
migration. Existing billing and scoring records are not changed by the new
migration sequence.

New migrations 045–047 harden publication, restore draft-only owner deletion, preserve explicit OPEN squares,
freeze participant rename at kickoff, and protect family availability and locked
board projections. They require compatible hosted function definitions and
should be applied before releasing the candidate Pages application. Apply 048
**only after** confirming the deployed service-only board creation endpoint,
otherwise the old browser/Pages creation path may fail. Never replay 041–044
against the live database. Recheck exact migration ledger, function definitions,
role grants, and release smoke tests before each deployment stage.
