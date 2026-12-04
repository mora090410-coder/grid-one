-- Free publication: remove commercial rejection only. Preserve activation records,
-- historical entitlements, ownership, revision checks, locks and all existing grants.
-- Compatibility response fields remain temporarily for older clients.
BEGIN;
DO $migration$
DECLARE signature text; definition text;
  old_gate constant text := $gate$    IF entitlement_row.status <> 'active' THEN
      RAISE EXCEPTION USING
        MESSAGE = format(
          'PUBLISH_ENTITLEMENT_INACTIVE:%s:%s:%s',
          entitlement_row.tier,
          used_count,
          entitlement_row.boards_allowance
        ),
        ERRCODE = 'P0001';
    END IF;

    IF used_count >= entitlement_row.boards_allowance THEN
      RAISE EXCEPTION USING
        MESSAGE = format(
          'PUBLISH_ALLOWANCE_EXHAUSTED:%s:%s:%s',
          entitlement_row.tier,
          used_count,
          entitlement_row.boards_allowance
        ),
        ERRCODE = 'P0001';
    END IF;

$gate$;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.gridone_publish_board(uuid,uuid,bigint,smallint[],smallint[],jsonb,jsonb,jsonb,boolean)',
    'public.gridone_share_board(uuid,uuid,bigint)'
  ] LOOP
    definition := pg_get_functiondef(signature::regprocedure);
    IF (length(definition)-length(replace(definition,old_gate,''))) / length(old_gate) <> 1 THEN
      RAISE EXCEPTION 'Free publication prerequisite mismatch: %', signature;
    END IF;
    EXECUTE replace(definition,old_gate,'');
  END LOOP;
END;
$migration$;
COMMIT;
