SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
ALTER TABLE public.family_board_access ALTER COLUMN expires_at DROP NOT NULL;
UPDATE public.family_board_access SET expires_at=NULL WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > clock_timestamp());
CREATE OR REPLACE FUNCTION public.gridone_family_access(p_action text,p_contest_id uuid DEFAULT NULL,p_owner_id uuid DEFAULT NULL,p_expected_revision bigint DEFAULT NULL,p_label text DEFAULT NULL,p_token_hash text DEFAULT NULL,p_cells integer[] DEFAULT NULL,p_changes jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 target_id uuid;
 current_board public.contests%ROWTYPE;
 access_row public.family_board_access%ROWTYPE;
 seller_row public.seller_links%ROWTYPE;
 next_board jsonb;
 changes_seen integer[] := '{}';
 cell integer;
 change jsonb;
 label_value text;
 next_name text;
 next_revision bigint;
 effective_board jsonb;
 conflicts jsonb := '[]'::jsonb;
 server_name text;
 expected_name text;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('invite','revoke','read','edit','reassign') THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
 IF p_action IN ('read','edit') THEN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'family_access_denied'; END IF;
  SELECT contest_id INTO target_id FROM public.family_board_access WHERE token_hash=p_token_hash;
  IF target_id IS NULL OR (p_contest_id IS NOT NULL AND p_contest_id<>target_id) THEN RAISE EXCEPTION 'family_access_denied'; END IF;
 ELSE target_id:=p_contest_id;
 END IF;
 SELECT * INTO current_board FROM public.contests WHERE id=target_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'family_access_denied'; END IF;
 IF p_action NOT IN ('read','edit') AND (p_owner_id IS NULL OR p_owner_id<>current_board.owner_id) THEN RAISE EXCEPTION 'family_access_denied'; END IF;
 IF current_board.published_at IS NOT NULL OR current_board.axis_locked_at IS NOT NULL OR current_board.status NOT IN ('draft','reconciling','ready') THEN RAISE EXCEPTION 'family_board_locked'; END IF;
 IF p_action IN ('read','edit') THEN
  SELECT * INTO access_row FROM public.family_board_access WHERE token_hash=p_token_hash AND contest_id=target_id FOR UPDATE;
  IF NOT FOUND OR access_row.revoked_at IS NOT NULL OR (access_row.expires_at IS NOT NULL AND access_row.expires_at<=clock_timestamp()) OR EXISTS (SELECT 1 FROM unnest(access_row.cells) idx WHERE current_board.board_data->'allocationLabels'->>idx IS DISTINCT FROM access_row.label) THEN RAISE EXCEPTION 'family_access_denied'; END IF;
 END IF;
 IF p_action IN ('invite','revoke','reassign') AND (p_expected_revision IS NULL OR p_expected_revision<>current_board.revision) THEN RAISE EXCEPTION 'revision_conflict'; END IF;
 IF p_action IN ('invite','revoke','reassign') THEN
  label_value:=btrim(p_label);
  IF label_value IS NULL OR char_length(label_value) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
 END IF;
 IF p_action IN ('invite','reassign') THEN
  IF p_cells IS NULL OR cardinality(p_cells) NOT BETWEEN 1 AND 100 OR EXISTS (SELECT 1 FROM unnest(p_cells) idx WHERE idx IS NULL OR idx NOT BETWEEN 0 AND 99) OR (SELECT count(DISTINCT idx) FROM unnest(p_cells) idx)<>cardinality(p_cells) THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
  PERFORM public.gridone_validate_sales_board(current_board.board_data);
 END IF;
 IF p_action='invite' THEN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_cells) idx WHERE current_board.board_data->'allocationLabels'->>idx IS DISTINCT FROM label_value) THEN RAISE EXCEPTION 'family_access_denied'; END IF;
  UPDATE public.family_board_access SET revoked_at=clock_timestamp() WHERE contest_id=target_id AND label=label_value AND revoked_at IS NULL;
  INSERT INTO public.family_board_access(contest_id,label,token_hash,cells,expires_at) VALUES(target_id,label_value,p_token_hash,p_cells,NULL) RETURNING * INTO access_row;
  INSERT INTO public.seller_links(contest_id,label,code)
   SELECT target_id,label_value,substr(md5(gen_random_uuid()::text || clock_timestamp()::text),1,16)
   WHERE NOT EXISTS (SELECT 1 FROM public.seller_links existing WHERE existing.contest_id=target_id AND existing.label=label_value AND existing.revoked_at IS NULL);
  SELECT * INTO seller_row FROM public.seller_links WHERE contest_id=target_id AND label=label_value AND revoked_at IS NULL LIMIT 1;
 ELSIF p_action='revoke' THEN
  UPDATE public.family_board_access SET revoked_at=clock_timestamp() WHERE contest_id=target_id AND label=label_value AND revoked_at IS NULL;
 ELSIF p_action='reassign' THEN
  next_board:=current_board.board_data;
  IF NOT (next_board ? 'allocationLabels') THEN next_board:=jsonb_set(next_board,'{allocationLabels}',(SELECT jsonb_agg(NULL::text) FROM generate_series(1,100))); END IF;
  FOREACH cell IN ARRAY p_cells LOOP next_board:=jsonb_set(next_board,ARRAY['allocationLabels',cell::text],to_jsonb(label_value)); END LOOP;
  UPDATE public.family_board_access SET revoked_at=clock_timestamp() WHERE contest_id=target_id AND revoked_at IS NULL AND cells && p_cells;
  UPDATE public.contests SET board_data=next_board WHERE id=target_id RETURNING revision INTO next_revision;
 ELSIF p_action='edit' THEN
  IF p_expected_revision IS NULL THEN RAISE EXCEPTION 'revision_conflict'; END IF;
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_changes) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
  next_board:=current_board.board_data;
  FOR change IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
   IF jsonb_typeof(change) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
   IF EXISTS (SELECT 1 FROM jsonb_object_keys(change) k WHERE k NOT IN ('index','name','availability','expectedName','force')) OR jsonb_typeof(change->'index') IS DISTINCT FROM 'number' OR (change->>'index') !~ '^[0-9]{1,2}$' OR jsonb_typeof(change->'name') IS DISTINCT FROM 'string' OR char_length(btrim(change->>'name')) NOT BETWEEN 0 AND 80 THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
   cell:=(change->>'index')::integer;
   IF NOT cell=ANY(access_row.cells) THEN RAISE EXCEPTION 'family_access_denied'; END IF;
   IF cell=ANY(changes_seen) THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
   changes_seen:=array_append(changes_seen,cell);
   server_name:=coalesce(current_board.board_data->'squares'->cell->>0,'');
   IF p_expected_revision<>current_board.revision AND coalesce((change->>'force')::boolean,false) IS NOT TRUE THEN
    IF change ? 'expectedName' THEN
     expected_name:=coalesce(change->>'expectedName','');
     IF server_name IS DISTINCT FROM expected_name THEN
      conflicts:=conflicts || jsonb_build_array(jsonb_build_object('index',cell,'serverDisplayName',server_name,'clientExpectedDisplayName',expected_name,'proposedDisplayName',btrim(change->>'name')));
     END IF;
    ELSE RAISE EXCEPTION 'revision_conflict'; END IF;
   END IF;
   next_name:=btrim(change->>'name');
   IF next_name='' THEN next_name:=access_row.label; END IF;
   next_board:=jsonb_set(next_board,ARRAY['squares',cell::text],jsonb_build_array(next_name));
  END LOOP;
  IF jsonb_array_length(conflicts)>0 THEN
   RETURN jsonb_build_object('conflict',true,'revision',current_board.revision,'title',current_board.title,'label',access_row.label,'shareCode',current_board.share_code,'conflicts',conflicts,'cells',(
    SELECT jsonb_agg(jsonb_build_object('index',idx,'name',coalesce(current_board.board_data->'squares'->idx->>0,''),'available',(current_board.board_data->'squares'->idx=jsonb_build_array(access_row.label) OR current_board.board_data->'squares'->idx='[]'::jsonb)) ORDER BY idx) FROM unnest(access_row.cells) idx));
  END IF;
  UPDATE public.contests SET board_data=next_board WHERE id=target_id RETURNING revision INTO next_revision;
 END IF;
 IF p_action IN ('invite','revoke') THEN UPDATE public.contests SET updated_at=clock_timestamp() WHERE id=target_id RETURNING revision INTO next_revision; END IF;
 IF p_action<>'read' THEN
  INSERT INTO public.contest_audit_events(contest_id,actor_id,event_type,previous_revision,next_revision,details)
  VALUES(target_id,CASE WHEN p_action='edit' THEN NULL ELSE p_owner_id END,CASE WHEN p_action='reassign' THEN 'family_reassigned' ELSE 'family_' || p_action END,current_board.revision,next_revision,
   CASE WHEN p_action='reassign' THEN jsonb_build_object('label',label_value,'cells',p_cells) WHEN p_action='edit' THEN jsonb_build_object('accessId',access_row.id,'changes',p_changes) ELSE jsonb_build_object('label',label_value) END);
 END IF;
 IF p_action='invite' THEN RETURN jsonb_build_object('label',label_value,'cells',p_cells,'expiresAt',NULL,'revision',next_revision,'buyerCode',seller_row.code); END IF;
 IF p_action IN ('revoke','reassign') THEN RETURN jsonb_build_object('revision',next_revision); END IF;
 SELECT * INTO seller_row FROM public.seller_links WHERE contest_id=target_id AND label=access_row.label AND revoked_at IS NULL LIMIT 1;
 effective_board:=coalesce(next_board,current_board.board_data);
 RETURN jsonb_build_object('title',current_board.title,'label',access_row.label,'shareCode',current_board.share_code,'buyerCode',seller_row.code,'revision',coalesce(next_revision,current_board.revision),'merged',(p_action='edit' AND p_expected_revision<>current_board.revision),'cells',(
  SELECT jsonb_agg(jsonb_build_object('index',idx,'name',coalesce(effective_board->'squares'->idx->>0,''),'available',(effective_board->'squares'->idx=jsonb_build_array(access_row.label) OR effective_board->'squares'->idx='[]'::jsonb)) ORDER BY idx) FROM unnest(access_row.cells) idx));
END;
$$;
REVOKE ALL ON FUNCTION public.gridone_family_access(text,uuid,uuid,bigint,text,text,integer[],jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridone_family_access(text,uuid,uuid,bigint,text,text,integer[],jsonb) TO service_role;
CREATE OR REPLACE FUNCTION public.gridone_seller_link(p_action text,p_contest_id uuid DEFAULT NULL,p_owner_id uuid DEFAULT NULL,p_label text DEFAULT NULL,p_code text DEFAULT NULL,p_cells integer[] DEFAULT NULL,p_name text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 target_id uuid;
 board public.contests%ROWTYPE;
 link public.seller_links%ROWTYPE;
 next_board jsonb;
 next_revision bigint;
 label_value text;
 name_value text;
 cell integer;
 is_open boolean;
 links jsonb;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('sync','rotate','read','claim') THEN RAISE EXCEPTION 'seller_invalid_request'; END IF;
 IF p_action IN ('read','claim') THEN
  IF p_code IS NULL OR p_code !~ '^[a-f0-9]{16}$' THEN RAISE EXCEPTION 'seller_access_denied'; END IF;
  SELECT contest_id INTO target_id FROM public.seller_links WHERE code=p_code;
  IF target_id IS NULL THEN RAISE EXCEPTION 'seller_access_denied'; END IF;
 ELSE target_id:=p_contest_id; END IF;
 IF p_action='read' THEN SELECT * INTO board FROM public.contests WHERE id=target_id;
 ELSE SELECT * INTO board FROM public.contests WHERE id=target_id FOR UPDATE; END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'seller_access_denied'; END IF;
 IF p_action IN ('sync','rotate') AND (p_owner_id IS NULL OR p_owner_id<>board.owner_id) THEN RAISE EXCEPTION 'seller_access_denied'; END IF;
 is_open:=board.published_at IS NULL AND board.axis_locked_at IS NULL AND board.status IN ('draft','reconciling','ready');
 IF p_action IN ('read','claim') THEN
  SELECT * INTO link FROM public.seller_links WHERE code=p_code AND contest_id=target_id;
  IF NOT FOUND OR link.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'seller_access_denied'; END IF;
 END IF;
 IF p_action='sync' THEN
  IF NOT is_open THEN RAISE EXCEPTION 'seller_board_locked'; END IF;
  INSERT INTO public.seller_links(contest_id,label,code)
   SELECT target_id,labels.value,substr(md5(gen_random_uuid()::text || clock_timestamp()::text),1,16)
   FROM (SELECT DISTINCT value FROM jsonb_array_elements_text(coalesce(board.board_data->'allocationLabels','[]'::jsonb))) labels
   WHERE labels.value IS NOT NULL AND labels.value<>'' AND NOT EXISTS (SELECT 1 FROM public.seller_links existing WHERE existing.contest_id=target_id AND existing.label=labels.value AND existing.revoked_at IS NULL);
 ELSIF p_action='rotate' THEN
  label_value:=btrim(p_label);
  IF label_value IS NULL OR char_length(label_value) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'seller_invalid_request'; END IF;
  IF NOT is_open THEN RAISE EXCEPTION 'seller_board_locked'; END IF;
  UPDATE public.seller_links SET revoked_at=clock_timestamp() WHERE contest_id=target_id AND label=label_value AND revoked_at IS NULL;
  INSERT INTO public.seller_links(contest_id,label,code) VALUES(target_id,label_value,substr(md5(gen_random_uuid()::text || clock_timestamp()::text),1,16));
  INSERT INTO public.contest_audit_events(contest_id,actor_id,event_type,previous_revision,next_revision,details) VALUES(target_id,p_owner_id,'seller_link_rotated',board.revision,board.revision,jsonb_build_object('label',label_value));
 ELSIF p_action='claim' THEN
  IF NOT is_open THEN RAISE EXCEPTION 'seller_board_locked'; END IF;
  name_value:=btrim(p_name);
  IF name_value IS NULL OR char_length(name_value) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'seller_invalid_request'; END IF;
  IF p_cells IS NULL OR cardinality(p_cells) NOT BETWEEN 1 AND 10 OR EXISTS (SELECT 1 FROM unnest(p_cells) idx WHERE idx IS NULL OR idx NOT BETWEEN 0 AND 99) OR (SELECT count(DISTINCT idx) FROM unnest(p_cells) idx)<>cardinality(p_cells) THEN RAISE EXCEPTION 'seller_invalid_request'; END IF;
  IF lower(regexp_replace(normalize(name_value,NFKC),'[[:space:]]+','','g'))=lower(regexp_replace(normalize(link.label,NFKC),'[[:space:]]+','','g')) THEN RAISE EXCEPTION 'seller_name_matches_label'; END IF;
  next_board:=board.board_data;
  FOREACH cell IN ARRAY p_cells LOOP
   IF next_board->'allocationLabels'->>cell IS DISTINCT FROM link.label THEN RAISE EXCEPTION 'seller_access_denied'; END IF;
   IF NOT (next_board->'squares'->cell=jsonb_build_array(link.label) OR next_board->'squares'->cell='[]'::jsonb) THEN RAISE EXCEPTION 'seller_square_taken:%',cell+1; END IF;
   next_board:=jsonb_set(next_board,ARRAY['squares',cell::text],jsonb_build_array(name_value));
  END LOOP;
  UPDATE public.contests SET board_data=next_board WHERE id=target_id RETURNING revision INTO next_revision;
  INSERT INTO public.contest_audit_events(contest_id,actor_id,event_type,previous_revision,next_revision,details) VALUES(target_id,NULL,'seller_claim',board.revision,next_revision,jsonb_build_object('linkId',link.id,'label',link.label,'cells',to_jsonb(p_cells),'name',name_value));
  RETURN jsonb_build_object('cells',to_jsonb(p_cells),'name',name_value,'label',link.label,'shareCode',board.share_code,'revision',next_revision);
 END IF;
 IF p_action IN ('sync','rotate') THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('label',active.label,'code',active.code) ORDER BY active.label),'[]'::jsonb) INTO links
  FROM public.seller_links active WHERE active.contest_id=target_id AND active.revoked_at IS NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(board.board_data->'allocationLabels','[]'::jsonb)) current(value) WHERE current.value=active.label);
  RETURN jsonb_build_object('links',links);
 END IF;
 RETURN jsonb_build_object('title',board.title,'label',link.label,'shareCode',board.share_code,'revision',board.revision,'open',is_open,'sideTeamName',board.side_team_name,'topTeamName',board.top_team_name,'gameStartsAt',board.game_starts_at,'cells',coalesce((
  SELECT jsonb_agg(jsonb_build_object('index',(idx-1)::integer,'available',(board.board_data->'squares'->((idx-1)::integer)=jsonb_build_array(link.label) OR board.board_data->'squares'->((idx-1)::integer)='[]'::jsonb)) ORDER BY idx)
  FROM jsonb_array_elements_text(board.board_data->'allocationLabels') WITH ORDINALITY labels(value,idx) WHERE labels.value=link.label),'[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.gridone_seller_link(text,uuid,uuid,text,text,integer[],text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridone_seller_link(text,uuid,uuid,text,text,integer[],text) TO service_role;
CREATE OR REPLACE FUNCTION public.gridone_family_seller_link(p_token_hash text,p_action text DEFAULT 'read') RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE
 target_id uuid;
 board public.contests%ROWTYPE;
 access_row public.family_board_access%ROWTYPE;
 link public.seller_links%ROWTYPE;
 scope_cells integer[];
 available_count integer;
 result_state text;
BEGIN
 IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_action IS NULL OR p_action NOT IN ('read','create') THEN RAISE EXCEPTION 'family_invalid_request'; END IF;
 SELECT contest_id INTO target_id FROM public.family_board_access WHERE token_hash=p_token_hash;
 IF target_id IS NULL THEN RAISE EXCEPTION 'family_access_denied'; END IF;
 SELECT * INTO board FROM public.contests WHERE id=target_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'family_access_denied'; END IF;
 SELECT * INTO access_row FROM public.family_board_access WHERE token_hash=p_token_hash AND contest_id=board.id FOR UPDATE;
 IF NOT FOUND OR access_row.revoked_at IS NOT NULL OR (access_row.expires_at IS NOT NULL AND access_row.expires_at<=clock_timestamp()) THEN RAISE EXCEPTION 'family_access_denied'; END IF;
 SELECT array_agg((idx-1)::integer ORDER BY idx) INTO scope_cells FROM jsonb_array_elements_text(board.board_data->'allocationLabels') WITH ORDINALITY labels(value,idx) WHERE value=access_row.label;
 IF scope_cells IS NULL OR cardinality(scope_cells)<>cardinality(access_row.cells) OR NOT (scope_cells @> access_row.cells AND scope_cells <@ access_row.cells) THEN RAISE EXCEPTION 'family_access_denied'; END IF;
 SELECT count(*)::integer INTO available_count FROM unnest(scope_cells) cell WHERE board.board_data->'squares'->cell=jsonb_build_array(access_row.label) OR board.board_data->'squares'->cell='[]'::jsonb;
 SELECT * INTO link FROM public.seller_links WHERE contest_id=board.id AND label=access_row.label AND revoked_at IS NULL FOR UPDATE;
 IF board.published_at IS NOT NULL OR board.axis_locked_at IS NOT NULL OR board.status NOT IN ('draft','reconciling','ready') THEN result_state:='locked';
 ELSIF link.id IS NULL AND p_action='create' THEN
  INSERT INTO public.seller_links(contest_id,label,code) VALUES(board.id,access_row.label,substr(md5(gen_random_uuid()::text || clock_timestamp()::text),1,16)) RETURNING * INTO link;
  INSERT INTO public.contest_audit_events(contest_id,actor_id,event_type,previous_revision,next_revision,details) VALUES(board.id,NULL,'family.seller_link_created',board.revision,board.revision,jsonb_build_object('familyAccessId',access_row.id,'linkId',link.id));
  result_state:=CASE WHEN available_count=0 THEN 'no_available' ELSE 'active' END;
 ELSIF link.id IS NOT NULL THEN result_state:=CASE WHEN available_count=0 THEN 'no_available' ELSE 'active' END;
 ELSE result_state:=CASE WHEN available_count=0 THEN 'no_available' ELSE 'not_created' END;
 END IF;
 RETURN jsonb_build_object('state',result_state,'availableCount',available_count,'totalCount',cardinality(scope_cells)) || CASE WHEN link.id IS NOT NULL THEN jsonb_build_object('code',link.code) ELSE '{}'::jsonb END;
END;
$$;
REVOKE ALL ON FUNCTION public.gridone_family_seller_link(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridone_family_seller_link(text,text) TO service_role;