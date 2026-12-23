SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
CREATE OR REPLACE FUNCTION public.gridone_mutate_squares(p_contest_id uuid,p_owner_id uuid,p_expected_revision bigint,p_changes jsonb,p_force boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 current_contest public.contests%ROWTYPE;
 updated_contest public.contests%ROWTYPE;
 next_board jsonb;
 change jsonb;
 cell integer;
 seen_cells integer[] := '{}';
 conflicts jsonb := '[]'::jsonb;
 has_display_name boolean;
 has_allocation boolean;
 server_display text;
 server_allocation text;
 expected_display text;
 expected_allocation text;
 proposed_display text;
 proposed_allocation text;
 raw_display text;
 raw_allocation text;
 display_conflict boolean;
 allocation_conflict boolean;
BEGIN
 IF p_contest_id IS NULL OR p_owner_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision<1 THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
 IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_changes) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
 SELECT * INTO current_contest FROM public.contests c WHERE c.id=p_contest_id AND c.owner_id=p_owner_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'square_mutation_not_found'; END IF;
 IF current_contest.published_at IS NOT NULL OR current_contest.axis_locked_at IS NOT NULL OR current_contest.status NOT IN ('draft','reconciling','ready') THEN RAISE EXCEPTION 'square_mutation_board_locked'; END IF;
 next_board:=coalesce(current_contest.board_data,'{}'::jsonb);
 IF jsonb_typeof(next_board->'squares') IS DISTINCT FROM 'array' OR jsonb_array_length(next_board->'squares')<>100 THEN next_board:=jsonb_set(next_board,'{squares}',(SELECT jsonb_agg('[]'::jsonb) FROM generate_series(1,100))); END IF;
 IF NOT (next_board ? 'allocationLabels') OR jsonb_typeof(next_board->'allocationLabels') IS DISTINCT FROM 'array' OR jsonb_array_length(next_board->'allocationLabels')<>100 THEN next_board:=jsonb_set(next_board,'{allocationLabels}',(SELECT jsonb_agg(NULL::text) FROM generate_series(1,100))); END IF;
 FOR change IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
  IF jsonb_typeof(change) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
  IF jsonb_typeof(change->'index') IS DISTINCT FROM 'number' OR (change->>'index') !~ '^[0-9]{1,2}$' THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
  cell:=(change->>'index')::integer;
  IF cell<0 OR cell>99 OR cell=ANY(seen_cells) THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
  seen_cells:=array_append(seen_cells,cell);
  has_display_name:=change ? 'displayName';
  has_allocation:=change ? 'allocationLabel';
  IF NOT has_display_name AND NOT has_allocation THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
  proposed_display:=NULL;
  IF has_display_name THEN
   IF change->'displayName'<>'null'::jsonb THEN
    IF jsonb_typeof(change->'displayName') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
    raw_display:=btrim(change->>'displayName');
    IF char_length(raw_display)>80 THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
    proposed_display:=NULLIF(raw_display,'');
   END IF;
  END IF;
  proposed_allocation:=NULL;
  IF has_allocation THEN
   IF change->'allocationLabel'<>'null'::jsonb THEN
    IF jsonb_typeof(change->'allocationLabel') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
    raw_allocation:=btrim(change->>'allocationLabel');
    IF char_length(raw_allocation)>80 THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
    proposed_allocation:=NULLIF(raw_allocation,'');
   END IF;
  END IF;
  server_display:=NULLIF(btrim(coalesce(next_board->'squares'->cell->>0,'')),'');
  server_allocation:=NULLIF(btrim(coalesce(next_board->'allocationLabels'->>cell,'')),'');
  IF current_contest.revision<>p_expected_revision AND NOT coalesce(p_force,false) THEN
   display_conflict:=false;
   allocation_conflict:=false;
   IF has_display_name THEN
    IF change ? 'expectedDisplayName' THEN expected_display:=NULLIF(btrim(coalesce(change->>'expectedDisplayName','')),'');display_conflict:=server_display IS DISTINCT FROM expected_display;
    ELSE display_conflict:=true; END IF;
   END IF;
   IF has_allocation THEN
    IF change ? 'expectedAllocationLabel' THEN expected_allocation:=NULLIF(btrim(coalesce(change->>'expectedAllocationLabel','')),'');allocation_conflict:=server_allocation IS DISTINCT FROM expected_allocation;
    ELSE allocation_conflict:=true; END IF;
   END IF;
   IF display_conflict OR allocation_conflict THEN
    conflicts:=conflicts || jsonb_build_array(jsonb_build_object('index',cell,'serverDisplayName',server_display,'clientExpectedDisplayName',CASE WHEN change ? 'expectedDisplayName' THEN NULLIF(btrim(coalesce(change->>'expectedDisplayName','')),'') ELSE NULL END,'proposedDisplayName',CASE WHEN has_display_name THEN proposed_display ELSE server_display END,'serverAllocationLabel',server_allocation,'clientExpectedAllocationLabel',CASE WHEN change ? 'expectedAllocationLabel' THEN NULLIF(btrim(coalesce(change->>'expectedAllocationLabel','')),'') ELSE NULL END,'proposedAllocationLabel',CASE WHEN has_allocation THEN proposed_allocation ELSE server_allocation END));
   END IF;
  END IF;
  IF has_display_name THEN next_board:=jsonb_set(next_board,ARRAY['squares',cell::text],CASE WHEN proposed_display IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(proposed_display) END); END IF;
  IF has_allocation THEN next_board:=jsonb_set(next_board,ARRAY['allocationLabels',cell::text],CASE WHEN proposed_allocation IS NULL THEN 'null'::jsonb ELSE to_jsonb(proposed_allocation) END); END IF;
 END LOOP;
 IF jsonb_array_length(conflicts)>0 THEN RETURN jsonb_build_object('ok',false,'conflict',true,'merged',false,'revision',current_contest.revision,'updatedAt',current_contest.updated_at,'board',current_contest.board_data,'conflicts',conflicts); END IF;
 PERFORM public.gridone_validate_sales_board(next_board);
 UPDATE public.contests c SET board_data=next_board WHERE c.id=current_contest.id RETURNING c.* INTO updated_contest;
 INSERT INTO public.contest_audit_events(contest_id,actor_id,event_type,previous_revision,next_revision,details) VALUES(current_contest.id,p_owner_id,'squares.mutated',current_contest.revision,updated_contest.revision,jsonb_build_object('indices',to_jsonb(seen_cells),'merged',current_contest.revision<>p_expected_revision,'forced',coalesce(p_force,false)));
 RETURN jsonb_build_object('ok',true,'conflict',false,'merged',current_contest.revision<>p_expected_revision,'revision',updated_contest.revision,'updatedAt',updated_contest.updated_at,'board',updated_contest.board_data,'updatedIndices',to_jsonb(seen_cells));
END;
$$;
REVOKE ALL ON FUNCTION public.gridone_mutate_squares(uuid,uuid,bigint,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridone_mutate_squares(uuid,uuid,bigint,jsonb,boolean) TO service_role;
CREATE OR REPLACE FUNCTION public.gridone_update_draft_axes(p_contest_id uuid,p_owner_id uuid,p_expected_revision bigint,p_is_dynamic boolean,p_left_axis jsonb,p_top_axis jsonb,p_left_axis_by_quarter jsonb DEFAULT NULL,p_top_axis_by_quarter jsonb DEFAULT NULL,p_allow_open_squares boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 current_contest public.contests%ROWTYPE;
 updated_contest public.contests%ROWTYPE;
 next_board jsonb;
BEGIN
 SELECT * INTO current_contest FROM public.contests c WHERE c.id=p_contest_id AND c.owner_id=p_owner_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'square_mutation_not_found'; END IF;
 IF current_contest.published_at IS NOT NULL OR current_contest.axis_locked_at IS NOT NULL OR current_contest.status NOT IN ('draft','reconciling','ready') THEN RAISE EXCEPTION 'square_mutation_board_locked'; END IF;
 IF p_expected_revision IS NULL OR p_expected_revision<1 THEN RAISE EXCEPTION 'square_mutation_invalid_request'; END IF;
 IF current_contest.revision<>p_expected_revision THEN RETURN jsonb_build_object('ok',false,'conflict',true,'merged',false,'reason','axes_revision_conflict','revision',current_contest.revision,'updatedAt',current_contest.updated_at,'board',current_contest.board_data,'conflicts','[]'::jsonb); END IF;
 next_board:=coalesce(current_contest.board_data,'{}'::jsonb);
 next_board:=jsonb_set(next_board,'{isDynamic}',to_jsonb(coalesce(p_is_dynamic,false)));
 next_board:=jsonb_set(next_board,'{leftAxis}',coalesce(p_left_axis,(SELECT jsonb_agg(NULL::integer) FROM generate_series(1,10))));
 next_board:=jsonb_set(next_board,'{topAxis}',coalesce(p_top_axis,(SELECT jsonb_agg(NULL::integer) FROM generate_series(1,10))));
 IF coalesce(p_is_dynamic,false) THEN
  IF p_left_axis_by_quarter IS NOT NULL THEN next_board:=jsonb_set(next_board,'{leftAxisByQuarter}',p_left_axis_by_quarter); END IF;
  IF p_top_axis_by_quarter IS NOT NULL THEN next_board:=jsonb_set(next_board,'{topAxisByQuarter}',p_top_axis_by_quarter); END IF;
 ELSE next_board:=next_board-'leftAxisByQuarter'-'topAxisByQuarter'; END IF;
 IF p_allow_open_squares IS NOT NULL THEN next_board:=jsonb_set(next_board,'{allowOpenSquares}',to_jsonb(p_allow_open_squares)); END IF;
 PERFORM public.gridone_validate_number_sets(next_board,false);
 UPDATE public.contests c SET board_data=next_board WHERE c.id=current_contest.id RETURNING c.* INTO updated_contest;
 RETURN jsonb_build_object('ok',true,'merged',current_contest.revision<>p_expected_revision,'revision',updated_contest.revision,'updatedAt',updated_contest.updated_at,'board',updated_contest.board_data);
END;
$$;
REVOKE ALL ON FUNCTION public.gridone_update_draft_axes(uuid,uuid,bigint,boolean,jsonb,jsonb,jsonb,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridone_update_draft_axes(uuid,uuid,bigint,boolean,jsonb,jsonb,jsonb,jsonb,boolean) TO service_role;