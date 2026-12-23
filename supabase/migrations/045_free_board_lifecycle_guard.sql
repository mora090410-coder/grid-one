-- 044 is the production free-only lifecycle. Keep its nullable sales drafts,
-- historical records intact. Blank allocation-only cells remain OPEN. The old RPC
-- names remain usable by the existing Pages release during cutover.
BEGIN;

-- Restore the product's no-deletion guard for shared/published identity. The
-- hosted 044 policy was broader than the public board trust contract.
DROP POLICY "Organizer can delete owned contests" ON public.contests;
CREATE POLICY "Organizer can delete owned draft contests" ON public.contests
FOR DELETE TO authenticated USING ((SELECT auth.uid()) = owner_id
  AND status IN ('draft','reconciling','ready')
  AND shared_at IS NULL AND published_at IS NULL);

DO $migration$
DECLARE
 definition text;
 anchor text := $old$ IF NOT FOUND OR current_contest.revision<>p_expected_revision THEN RETURN; END IF;
 IF current_contest.game_external_id IS NULL OR current_contest.game_starts_at IS NULL THEN$old$;
 replacement text := $new$ IF NOT FOUND OR current_contest.revision<>p_expected_revision THEN RETURN; END IF;
 IF current_contest.published_at IS NOT NULL
   OR current_contest.status NOT IN ('draft','reconciling','ready')
   OR EXISTS (SELECT 1 FROM public.public_board_snapshots snapshot WHERE snapshot.contest_id=current_contest.id)
 THEN
   RAISE EXCEPTION 'Only a board in preparation can be published';
 END IF;
 IF current_contest.game_external_id IS NULL OR current_contest.game_starts_at IS NULL THEN$new$;
 allocation_fill text := $old$ SELECT jsonb_agg(CASE WHEN jsonb_array_length(cell.value)=1 THEN cell.value WHEN NULLIF(btrim(coalesce(current_contest.board_data->'allocationLabels'->>((cell.ordinality-1)::integer),'')),'') IS NOT NULL THEN jsonb_build_array(btrim(current_contest.board_data->'allocationLabels'->>((cell.ordinality-1)::integer))) ELSE '[]'::jsonb END ORDER BY cell.ordinality)
 INTO effective_names FROM jsonb_array_elements(p_normalized_names) WITH ORDINALITY AS cell(value,ordinality);$old$;
BEGIN
 definition := pg_get_functiondef('public.gridone_publish_board(uuid,uuid,bigint,smallint[],smallint[],jsonb,jsonb,jsonb,boolean)'::regprocedure);
 IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor) <> 1
 OR (length(definition)-length(replace(definition,allocation_fill,'')))/length(allocation_fill) <> 1 THEN
   RAISE EXCEPTION 'Free publication prerequisite mismatch';
 END IF;
 definition := replace(definition,anchor,replacement);
 -- Do not invent purchasers from allocation labels.
 EXECUTE replace(definition,allocation_fill,' effective_names:=p_normalized_names;');
END;
$migration$;

-- Explicit narrow free response contract without altering the historic
-- signature. Existing function acquires the owner/revision row lock.
CREATE FUNCTION public.gridone_share_free_board(p_contest_id uuid,p_owner_id uuid,p_expected_revision bigint)
RETURNS TABLE(shared boolean,share_code text,next_revision bigint,shared_at timestamptz)
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT r.shared,r.share_code,r.next_revision,r.shared_at
 FROM public.gridone_share_board(p_contest_id,p_owner_id,p_expected_revision) r;
$$;

CREATE FUNCTION public.gridone_publish_free_board(p_contest_id uuid,p_owner_id uuid,p_expected_revision bigint,p_side_axis smallint[],p_top_axis smallint[],p_normalized_names jsonb,p_public_board jsonb,p_matchup jsonb,p_allow_open_squares boolean DEFAULT false)
RETURNS TABLE(published boolean,share_code text,next_revision bigint,published_at timestamptz)
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT r.published,r.share_code,r.next_revision,r.published_at
 FROM public.gridone_publish_board(p_contest_id,p_owner_id,p_expected_revision,p_side_axis,p_top_axis,p_normalized_names,p_public_board,p_matchup,p_allow_open_squares) r;
$$;

REVOKE ALL ON FUNCTION public.gridone_share_free_board(uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridone_share_free_board(uuid,uuid,bigint) TO service_role;
REVOKE ALL ON FUNCTION public.gridone_publish_free_board(uuid,uuid,bigint,smallint[],smallint[],jsonb,jsonb,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridone_publish_free_board(uuid,uuid,bigint,smallint[],smallint[],jsonb,jsonb,jsonb,boolean) TO service_role;
COMMIT;
