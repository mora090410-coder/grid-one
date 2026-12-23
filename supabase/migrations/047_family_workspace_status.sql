-- Based on the deployed 042 family access definition. Never return a locked
-- board destination before validating the private capability. Permanent
-- capabilities and optimistic expected-name conflict handling remain intact.
BEGIN;
DO $migration$
DECLARE
 definition text;
 locked_guard text := $old$ IF current_board.published_at IS NOT NULL OR current_board.axis_locked_at IS NOT NULL OR current_board.status NOT IN ('draft','reconciling','ready') THEN RAISE EXCEPTION 'family_board_locked'; END IF;
$old$;
 guard_anchor text := $old$ IF p_action IN ('invite','revoke','reassign') AND (p_expected_revision IS NULL OR p_expected_revision<>current_board.revision) THEN$old$;
 replacement text := $new$ IF current_board.published_at IS NOT NULL OR current_board.axis_locked_at IS NOT NULL OR current_board.status NOT IN ('draft','reconciling','ready') THEN
  IF p_action='read' THEN
    RETURN jsonb_build_object('locked',true,'title',current_board.title,'expiresAt',access_row.expires_at,
      'shareCode',CASE WHEN current_board.status IN ('published','live','final','archived')
        AND EXISTS (SELECT 1 FROM public.public_board_snapshots s WHERE s.contest_id=current_board.id AND s.withdrawn_at IS NULL)
        THEN current_board.share_code ELSE NULL END);
  END IF;
  RAISE EXCEPTION 'family_board_locked';
 END IF;
 IF p_action IN ('invite','revoke','reassign') AND (p_expected_revision IS NULL OR p_expected_revision<>current_board.revision) THEN$new$;
 read_projection text := $old$ RETURN jsonb_build_object('title',current_board.title,'label',access_row.label,'shareCode',current_board.share_code,'buyerCode',seller_row.code,'revision',$old$;
 next_projection text := $new$ RETURN jsonb_build_object('title',current_board.title,'label',access_row.label,'shareCode',CASE WHEN current_board.shared_at IS NOT NULL THEN current_board.share_code ELSE NULL END,'expiresAt',access_row.expires_at,'revision',$new$;
old_declare text := $old$ expected_name text;
BEGIN$old$;
 new_declare text := $new$ expected_name text;
 archived_notes jsonb;
BEGIN$new$;
 old_reassign text := $old$ ELSIF p_action='reassign' THEN
  next_board:=current_board.board_data;$old$;
 new_reassign text := $new$ ELSIF p_action='reassign' THEN
  IF p_changes IS DISTINCT FROM '{"reviewPaymentNotes":true}'::jsonb THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
  next_board:=current_board.board_data;$new$;
 old_revoke text := $old$  UPDATE public.family_board_access SET revoked_at=clock_timestamp() WHERE contest_id=target_id AND revoked_at IS NULL AND cells && p_cells;$old$;
 new_revoke text := $new$  SELECT coalesce(jsonb_agg(to_jsonb(entry)),'[]'::jsonb) INTO archived_notes
   FROM (SELECT * FROM public.contest_entries WHERE contest_id=target_id AND cell_index=ANY(p_cells) FOR UPDATE) entry;
  UPDATE public.contest_entries SET paid_status='unknown',seller_label=NULL WHERE contest_id=target_id AND cell_index=ANY(p_cells);
  UPDATE public.family_board_access SET revoked_at=clock_timestamp() WHERE contest_id=target_id AND revoked_at IS NULL AND cells && p_cells;$new$;
 old_audit text := $old$CASE WHEN p_action='reassign' THEN jsonb_build_object('label',label_value,'cells',p_cells)$old$;
 new_audit text := $new$CASE WHEN p_action='reassign' THEN jsonb_build_object('label',label_value,'cells',p_cells,'paymentNotes',archived_notes)$new$;
 old_conflict_share text := $old$'shareCode',current_board.share_code,'conflicts',conflicts$old$;
 new_conflict_share text := $new$'shareCode',CASE WHEN current_board.shared_at IS NOT NULL THEN current_board.share_code ELSE NULL END,'conflicts',conflicts$new$;
 old_clear text := $old$   IF next_name='' THEN next_name:=access_row.label; END IF;
   next_board:=jsonb_set(next_board,ARRAY['squares',cell::text],jsonb_build_array(next_name));$old$;
 new_clear text := $new$   next_board:=jsonb_set(next_board,ARRAY['squares',cell::text],CASE WHEN next_name='' THEN '[]'::jsonb ELSE jsonb_build_array(next_name) END);
   IF change ? 'availability' THEN
    IF change->'availability' NOT IN ('"unspecified"'::jsonb,'"available"'::jsonb,'"unavailable"'::jsonb) THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
    IF NOT (next_board ? 'availability') THEN next_board:=jsonb_set(next_board,'{availability}',(SELECT jsonb_agg('unspecified'::text) FROM generate_series(1,100))); END IF;
    next_board:=jsonb_set(next_board,ARRAY['availability',cell::text],change->'availability');
   END IF;$new$;
 old_conflict text := $old$     IF server_name IS DISTINCT FROM expected_name THEN$old$;
 new_conflict text := $new$     IF server_name IS DISTINCT FROM expected_name OR change ? 'availability' THEN$new$;
 before_cells text := $old$'available',(current_board.board_data->'squares'->idx=jsonb_build_array(access_row.label) OR current_board.board_data->'squares'->idx='[]'::jsonb)$old$;
 after_cells text := $new$'availability',coalesce(current_board.board_data->'availability'->>idx,'unspecified'),'available',((current_board.board_data->'squares'->idx=jsonb_build_array(access_row.label) OR (current_board.board_data->'squares'->idx='[]'::jsonb AND current_board.board_data->'availability'->>idx='available')) AND current_board.board_data->'availability'->>idx IS DISTINCT FROM 'unavailable')$new$;
 before_effective text := $old$'available',(effective_board->'squares'->idx=jsonb_build_array(access_row.label) OR effective_board->'squares'->idx='[]'::jsonb)$old$;
 after_effective text := $new$'availability',coalesce(effective_board->'availability'->>idx,'unspecified'),'available',((effective_board->'squares'->idx=jsonb_build_array(access_row.label) OR (effective_board->'squares'->idx='[]'::jsonb AND effective_board->'availability'->>idx='available')) AND effective_board->'availability'->>idx IS DISTINCT FROM 'unavailable')$new$;
BEGIN
 definition := pg_get_functiondef('public.gridone_family_access(text,uuid,uuid,bigint,text,text,integer[],jsonb)'::regprocedure);
 IF (length(definition)-length(replace(definition,locked_guard,'')))/length(locked_guard) <> 1
 OR (length(definition)-length(replace(definition,guard_anchor,'')))/length(guard_anchor) <> 1
 OR (length(definition)-length(replace(definition,read_projection,'')))/length(read_projection) <> 1
 OR (length(definition)-length(replace(definition,old_clear,'')))/length(old_clear) <> 1
 OR (length(definition)-length(replace(definition,old_declare,'')))/length(old_declare) <> 1
 OR (length(definition)-length(replace(definition,old_reassign,'')))/length(old_reassign) <> 1
 OR (length(definition)-length(replace(definition,old_revoke,'')))/length(old_revoke) <> 1
 OR (length(definition)-length(replace(definition,old_audit,'')))/length(old_audit) <> 1
 OR (length(definition)-length(replace(definition,old_conflict_share,'')))/length(old_conflict_share) <> 1
 OR (length(definition)-length(replace(definition,old_conflict,'')))/length(old_conflict) <> 1
 OR (length(definition)-length(replace(definition,before_cells,'')))/length(before_cells) <> 1
 OR (length(definition)-length(replace(definition,before_effective,'')))/length(before_effective) <> 1 THEN
  RAISE EXCEPTION 'Family workspace prerequisite mismatch';
 END IF;
 definition := replace(definition,locked_guard,'');
 definition := replace(definition,guard_anchor,replacement);
 definition := replace(definition,read_projection,next_projection);
 definition := replace(definition,old_clear,new_clear);
 definition := replace(definition,old_declare,new_declare);
 definition := replace(definition,old_reassign,new_reassign);
 definition := replace(definition,old_revoke,new_revoke);
 definition := replace(definition,old_audit,new_audit);
 definition := replace(definition,old_conflict_share,new_conflict_share);
 definition := replace(definition,old_conflict,new_conflict);
 definition := replace(definition,before_cells,after_cells);
 definition := replace(definition,before_effective,after_effective);
 EXECUTE definition;
END;
$migration$;
DO $migration$
DECLARE
 definition text;
 replacements text[][] := ARRAY[
   ARRAY[$old$ IF NOT FOUND THEN RAISE EXCEPTION 'seller_access_denied'; END IF;
 IF p_action IN ('sync','rotate')$old$,
         $new$ IF NOT FOUND THEN RAISE EXCEPTION 'seller_access_denied'; END IF;
 IF board.shared_at IS NULL AND board.published_at IS NULL THEN RAISE EXCEPTION 'seller_board_not_shared'; END IF;
 IF p_action IN ('sync','rotate')$new$],
   ARRAY[$old$'gameStartsAt',board.game_starts_at,'cells'$old$,
         $new$'gameStartsAt',board.game_starts_at,'squarePrice',board.board_data->'participation'->>'squarePrice','instructions',board.board_data->'participation'->>'instructions','cells'$new$],
   ARRAY[$old$IF NOT (next_board->'squares'->cell=jsonb_build_array(link.label) OR next_board->'squares'->cell='[]'::jsonb) THEN$old$,
         $new$IF NOT (next_board->'squares'->cell=jsonb_build_array(link.label) OR (next_board->'squares'->cell='[]'::jsonb AND next_board->'availability'->>cell IS NOT DISTINCT FROM 'available')) OR next_board->'availability'->>cell='unavailable' THEN$new$],
   ARRAY[$old$  next_board:=board.board_data;
  FOREACH cell IN ARRAY p_cells LOOP$old$,
         $new$  next_board:=board.board_data;
  IF NOT (next_board ? 'availability') THEN next_board:=jsonb_set(next_board,'{availability}',(SELECT jsonb_agg('unspecified'::text) FROM generate_series(1,100))); END IF;
  FOREACH cell IN ARRAY p_cells LOOP$new$],
   ARRAY[$old$   next_board:=jsonb_set(next_board,ARRAY['squares',cell::text],jsonb_build_array(name_value));$old$,
         $new$   next_board:=jsonb_set(next_board,ARRAY['squares',cell::text],jsonb_build_array(name_value));
   next_board:=jsonb_set(next_board,ARRAY['availability',cell::text],'"unavailable"'::jsonb);$new$],
   ARRAY[$old$(board.board_data->'squares'->((idx-1)::integer)=jsonb_build_array(link.label) OR board.board_data->'squares'->((idx-1)::integer)='[]'::jsonb)$old$,
         $new$((board.board_data->'squares'->((idx-1)::integer)=jsonb_build_array(link.label) OR (board.board_data->'squares'->((idx-1)::integer)='[]'::jsonb AND board.board_data->'availability'->>((idx-1)::integer) IS NOT DISTINCT FROM 'available')) AND board.board_data->'availability'->>((idx-1)::integer) IS DISTINCT FROM 'unavailable')$new$]
 ];
 pair text[];
BEGIN
 definition:=pg_get_functiondef('public.gridone_seller_link(text,uuid,uuid,text,text,integer[],text)'::regprocedure);
 FOREACH pair SLICE 1 IN ARRAY replacements LOOP
   IF (length(definition)-length(replace(definition,pair[1],'')))/length(pair[1]) <> 1 THEN RAISE EXCEPTION 'Seller availability prerequisite mismatch'; END IF;
   definition:=replace(definition,pair[1],pair[2]);
 END LOOP;
 EXECUTE definition;
END;
$migration$;

DO $migration$
DECLARE
 definition text;
 before_code text := $old$CASE WHEN link.id IS NOT NULL THEN jsonb_build_object('code',link.code) ELSE '{}'::jsonb END$old$;
 after_code text := $new$CASE WHEN result_state='active' AND link.id IS NOT NULL THEN jsonb_build_object('code',link.code) ELSE '{}'::jsonb END$new$;
 before_gate text := $old$ IF board.published_at IS NOT NULL OR board.axis_locked_at IS NOT NULL OR board.status NOT IN ('draft','reconciling','ready') THEN result_state:='locked';$old$;
 after_gate text := $new$ IF board.published_at IS NOT NULL OR board.axis_locked_at IS NOT NULL OR board.status NOT IN ('draft','reconciling','ready') THEN result_state:='locked';
 ELSIF board.shared_at IS NULL THEN result_state:='not_shared';$new$;
 before_count text := $old$FROM unnest(scope_cells) cell WHERE board.board_data->'squares'->cell=jsonb_build_array(access_row.label) OR board.board_data->'squares'->cell='[]'::jsonb;$old$;
 after_count text := $new$FROM unnest(scope_cells) cell WHERE (board.board_data->'squares'->cell=jsonb_build_array(access_row.label) OR (board.board_data->'squares'->cell='[]'::jsonb AND board.board_data->'availability'->>cell IS NOT DISTINCT FROM 'available')) AND board.board_data->'availability'->>cell IS DISTINCT FROM 'unavailable';$new$;
BEGIN
 definition:=pg_get_functiondef('public.gridone_family_seller_link(text,text)'::regprocedure);
 IF (length(definition)-length(replace(definition,before_count,'')))/length(before_count) <> 1 OR (length(definition)-length(replace(definition,before_gate,'')))/length(before_gate) <> 1 OR (length(definition)-length(replace(definition,before_code,'')))/length(before_code) <> 1 THEN RAISE EXCEPTION 'Family seller availability prerequisite mismatch'; END IF;
 definition:=replace(definition,before_gate,after_gate);
 definition:=replace(definition,before_code,after_code);
 EXECUTE replace(definition,before_count,after_count);
END;
$migration$;
COMMIT;
