-- Apply AFTER the updated Pages server route (service-only contest creation) is deployed.
-- This is separate from the additive 041–043 sequence to avoid interrupting board creation.
BEGIN;
-- Only the service endpoint may originate contests with verified game metadata.
REVOKE INSERT (owner_id,title,season_year,game_external_id,game_starts_at,
  side_team_name,side_team_abbr,top_team_name,top_team_abbr,side_axis,top_axis,
  payout_labels,payout_descriptions,settings,board_data,score_test_mode)
ON TABLE public.contests FROM authenticated;
REVOKE INSERT ON TABLE public.contests FROM authenticated, anon, PUBLIC;

COMMIT;
