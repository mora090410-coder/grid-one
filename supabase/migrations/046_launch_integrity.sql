BEGIN;
-- Keep the existing renaming transaction, locks, ownership and audit behavior.
-- Effective corrections after kickoff must use the existing milestone correction
-- contract rather than silently reassign participants.
DO $migration$
DECLARE def text;
  before_guard constant text := $old$  v_previous := nullif(btrim(coalesce(v_board -> 'squares' -> p_cell_index ->> 0, '')), '');$old$;
  after_guard constant text := $new$  v_previous := nullif(btrim(coalesce(v_board -> 'squares' -> p_cell_index ->> 0, '')), '');
  IF v_previous IS DISTINCT FROM v_next AND EXISTS (
    SELECT 1 FROM public.contests
    WHERE id = p_contest_id AND (game_starts_at IS NULL OR clock_timestamp() >= game_starts_at)
  ) THEN
    RAISE EXCEPTION 'Square names are locked at kickoff.';
  END IF;$new$;
BEGIN
  def := pg_get_functiondef('public.gridone_rename_published_square(uuid,integer,text)'::regprocedure);
  IF (length(def)-length(replace(def,before_guard,''))) / length(before_guard) <> 1 THEN
    RAISE EXCEPTION 'Rename integrity prerequisite mismatch';
  END IF;
  EXECUTE replace(def,before_guard,after_guard);
END;
$migration$;
COMMIT;
