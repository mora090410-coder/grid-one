-- Return only a public board destination when an authorized family link encounters a locked board.
-- Preserve the original scoped edit RPC, guard checks and historical audit records.
BEGIN;
DO $migration$
DECLARE
  definition text;
  locked_guard text := $old$  IF current_board.published_at IS NOT NULL OR current_board.axis_locked_at IS NOT NULL
    OR current_board.status NOT IN ('draft','reconciling','ready') THEN RAISE EXCEPTION 'family_board_locked'; END IF;
$old$;
  guard_anchor text := $old$  IF p_action <> 'read' AND (p_expected_revision IS NULL OR p_expected_revision <> current_board.revision) THEN$old$;
  replacement text := $new$  IF current_board.published_at IS NOT NULL OR current_board.axis_locked_at IS NOT NULL
    OR current_board.status NOT IN ('draft','reconciling','ready') THEN
    IF p_action = 'read' THEN
      RETURN jsonb_build_object('locked',true,'title',current_board.title,'expiresAt',access_row.expires_at,
        'shareCode',CASE WHEN current_board.status IN ('published','live','final','archived')
          AND EXISTS (SELECT 1 FROM public.public_board_snapshots s WHERE s.contest_id=current_board.id AND s.withdrawn_at IS NULL)
          THEN current_board.share_code ELSE NULL END);
    END IF;
    RAISE EXCEPTION 'family_board_locked';
  END IF;
  IF p_action <> 'read' AND (p_expected_revision IS NULL OR p_expected_revision <> current_board.revision) THEN$new$;
  read_projection text := $old$RETURN jsonb_build_object('title',current_board.title,'label',access_row.label,'revision',coalesce(next_revision,current_board.revision),'cells',$old$;
  next_projection text := $new$RETURN jsonb_build_object('title',current_board.title,'label',access_row.label,'revision',coalesce(next_revision,current_board.revision),
    'expiresAt',access_row.expires_at,'shareCode',CASE WHEN current_board.shared_at IS NOT NULL THEN current_board.share_code ELSE NULL END,'cells',$new$;
BEGIN
  definition := pg_get_functiondef('public.gridone_family_access(text,uuid,uuid,bigint,text,text,integer[],jsonb)'::regprocedure);
  IF (length(definition)-length(replace(definition,locked_guard,'')))/length(locked_guard) <> 1
    OR (length(definition)-length(replace(definition,guard_anchor,'')))/length(guard_anchor) <> 1
    OR (length(definition)-length(replace(definition,read_projection,'')))/length(read_projection) <> 1 THEN
    RAISE EXCEPTION 'Family workspace prerequisite mismatch';
  END IF;
  definition := replace(definition,locked_guard,'');
  definition := replace(definition,guard_anchor,replacement);
  definition := replace(definition,read_projection,next_projection);
  EXECUTE definition;
END;
$migration$;
COMMIT;
