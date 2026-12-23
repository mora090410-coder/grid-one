import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Exercises the complete migration chain and the pregame sharing security boundary.

const DATABASE_NAME = 'gridone_free_lifecycle_test';
const DATABASE_USER = 'postgres';
const DATABASE_PASSWORD = 'gridone-free-test-password';
const POSTGRES_IMAGE = 'postgres:17';
const containerName = `gridone-free-${process.pid}-${randomUUID().slice(0, 8)}`;

const OWNER_ID = '30000000-0000-4000-8000-000000000001';
const STRANGER_ID = '30000000-0000-4000-8000-000000000002';
const ENTITLEMENT_ID = '30000000-0000-4000-8000-000000000010';
const CONTEST_ID = '30000000-0000-4000-8000-000000000011';
const OPEN_CONTEST_ID = '30000000-0000-4000-8000-000000000012';
const SHARE_CODE = 'CCCCC234';
const OPEN_SHARE_CODE = 'CCCCC235';
/** Index left OPEN at publish time on the open-squares board. */


const VALID_SIDE_AXIS = 'ARRAY[0,1,2,3,4,5,6,7,8,9]::smallint[]';
const VALID_TOP_AXIS = 'ARRAY[9,8,7,6,5,4,3,2,1,0]::smallint[]';
const names = Array.from({ length: 100 }, (_, index) => [`Buyer ${index + 1}`]);
const publicBoard = {
  leftAxis: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  topAxis: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
  squares: names,
  isDynamic: false,
};
const matchup = {
  sideTeamName: 'Chicago Bears',
  sideTeamAbbr: 'CHI',
  topTeamName: 'Green Bay Packers',
  topTeamAbbr: 'GB',
  gameExternalId: '401772999',
  gameStartsAt: '2026-09-13T17:00:00.000Z',
};

let containerStarted = false;

type CommandResult = { stdout: string; stderr: string };

const runCommand = (
  command: string,
  args: string[],
  input?: string,
  timeoutMs = 120_000,
) => new Promise<CommandResult>((resolveCommand, rejectCommand) => {
  const child = spawn(command, args, { env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  const timeout = setTimeout(() => {
    child.kill('SIGKILL');
    rejectCommand(new Error(`${command} timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.on('error', (error) => { clearTimeout(timeout); rejectCommand(error); });
  child.on('close', (code) => {
    clearTimeout(timeout);
    if (code === 0) { resolveCommand({ stdout, stderr }); return; }
    rejectCommand(new Error(`${command} ${args.join(' ')} exited with ${code}\n${stderr || stdout}`));
  });
  child.stdin.end(input);
});

const docker = (args: string[], input?: string, timeoutMs?: number) =>
  runCommand('docker', args, input, timeoutMs);

const psqlArgs = (extraArgs: string[]) => [
  'exec', '-e', `PGPASSWORD=${DATABASE_PASSWORD}`, '-i', containerName,
  'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', DATABASE_USER, '-d', DATABASE_NAME,
  ...extraArgs,
];

const executeSql = async (sql: string) => { await docker(psqlArgs(['-q']), sql); };

const queryScalar = async (sql: string) => {
  const { stdout } = await docker(psqlArgs(['-qAt', '-c', sql]));
  return stdout.trim();
};

const sqlText = (value: unknown) => `'${String(value ?? '').replaceAll("'", "''")}'`;

/** Runs SQL as an authenticated end user with `auth.uid()` bound to `userId`. */
const asUser = (userId: string, sql: string) => `
  SELECT set_config('request.jwt.claim.sub', '${userId}', false);
  SET ROLE authenticated;
  ${sql}
`;

const waitForPostgres = async () => {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      await docker(psqlArgs(['-qAt', '-c', 'SELECT 1']), undefined, 5_000);
      return;
    } catch {
      await new Promise(r => setTimeout(r, 250));
    }
  }
  throw new Error('Disposable PostgreSQL did not become ready within 60 seconds.');
};

const bootstrapSupabasePrimitives = async () => {
  await executeSql(`
    DO $roles$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END
    $roles$;

    ALTER ROLE service_role BYPASSRLS;

    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY, email text);

    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $function$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $function$;

    CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $function$
      SELECT coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user)
    $function$;

    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated, service_role;
  `);
};

/** Applies every migration on disk, including the new sharing migration. */
const applyAllMigrations = async () => {
  const directory = resolve(process.cwd(), 'supabase/migrations');
  const files = readdirSync(directory)
    .filter(file => /^\d{3}_.+\.sql$/.test(file))
    .sort();
  expect(files.some(file => file.startsWith('023_'))).toBe(true);
  expect(files.some(file => file.startsWith('026_'))).toBe(true);
  for (const file of files) {
    await executeSql(readFileSync(resolve(directory, file), 'utf8'));
  }
};

const salesBoard = {
  squares: Array.from({length:100},()=>[]),
  allocationLabels: Array.from({length:100},(_,i)=>i % 11 === 0 ? 'Mora family' : null),
  leftAxis: Array(10).fill(null), topAxis: Array(10).fill(null), isDynamic: false,
};
const revision = () => queryScalar(`SELECT revision FROM contests WHERE id='${CONTEST_ID}'`);
const share = async (id=CONTEST_ID, owner=OWNER_ID, rev?: string) => queryScalar(`
  SET ROLE service_role;
  SELECT row_to_json(result) FROM gridone_share_free_board('${id}','${owner}',${rev || await revision()}) result;
`);


const historicalId='30000000-0000-4000-8000-000000000030';
const dynamicId='30000000-0000-4000-8000-000000000032';
const unrelatedId='30000000-0000-4000-8000-000000000031';
const historySnapshot=()=> queryScalar(`SELECT jsonb_build_object(
  'entitlements',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.season_entitlements t),
  'activations',(SELECT jsonb_agg(to_jsonb(t) ORDER BY contest_id) FROM public.board_activations t),
  'orders',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.checkout_orders t),
  'unrelated',(SELECT to_jsonb(t) FROM public.contests t WHERE id='${unrelatedId}'))::text`);
const publish = async (id:string, owner=OWNER_ID, rev?:string, projection=publicBoard)=>queryScalar(`
  SET ROLE service_role;
  SELECT row_to_json(result) FROM public.gridone_publish_free_board('${id}','${owner}',${rev ?? await queryScalar(`SELECT revision FROM contests WHERE id='${id}'`)},
  ${VALID_SIDE_AXIS},${VALID_TOP_AXIS},${sqlText(JSON.stringify(projection.squares))}::jsonb,
  ${sqlText(JSON.stringify(projection))}::jsonb,${sqlText(JSON.stringify(matchup))}::jsonb,false) result;
`);

describe.sequential('free lifecycle, preserving historical commerce (disposable PostgreSQL)',()=>{
 let baseline='';
 beforeAll(async()=>{
  await docker(['run','--rm','--detach','--name',containerName,'--env',`POSTGRES_PASSWORD=${DATABASE_PASSWORD}`,'--env',`POSTGRES_DB=${DATABASE_NAME}`,POSTGRES_IMAGE]);
  containerStarted=true;
  await waitForPostgres(); await bootstrapSupabasePrimitives(); await applyAllMigrations();
  await executeSql(`
   INSERT INTO auth.users(id,email) VALUES ('${OWNER_ID}','owner@example.test'),('${STRANGER_ID}','other@example.test');
   INSERT INTO contests(id,owner_id,share_code,title,game_external_id,game_starts_at,board_data)
   VALUES ('${CONTEST_ID}','${OWNER_ID}','${SHARE_CODE}','First free board','401772999',now()+interval '1 day',${sqlText(JSON.stringify(publicBoard))}::jsonb),
   ('${OPEN_CONTEST_ID}','${OWNER_ID}','${OPEN_SHARE_CODE}','Second free board','401772999',now()+interval '1 day',${sqlText(JSON.stringify(publicBoard))}::jsonb),
   ('${historicalId}','${OWNER_ID}','HHHHH234','Historic board','401772999',now()+interval '1 day',${sqlText(JSON.stringify(publicBoard))}::jsonb),
   ('${unrelatedId}','${STRANGER_ID}','UUUUU234','Unrelated board','401772999',now()+interval '1 day',${sqlText(JSON.stringify(publicBoard))}::jsonb);
   INSERT INTO season_entitlements(id,owner_id,season_year,status,tier,boards_allowance,price_cents,currency)
   VALUES('${ENTITLEMENT_ID}','${OWNER_ID}',2026,'revoked','gameday',1,999,'usd');
   INSERT INTO board_activations(entitlement_id,contest_id) VALUES ('${ENTITLEMENT_ID}','${historicalId}');
   INSERT INTO checkout_orders(owner_id,contest_id,season_year,price_id,price_cents,currency,status)
   SELECT '${OWNER_ID}','${historicalId}',2026,'historical-test',999,'usd',status
   FROM (VALUES('paid'),('refunded'),('disputed')) AS historical(status);
  `);
  baseline=await historySnapshot();
 },300000);
 afterAll(async()=>{if(containerStarted) await docker(['rm','--force',containerName]).catch(()=>undefined);},60000);
 it('keeps browser RPCs and direct contest inserts denied',async()=>{
  await expect(executeSql(asUser(OWNER_ID,`SELECT * FROM gridone_share_free_board('${CONTEST_ID}','${OWNER_ID}',1);`))).rejects.toThrow(/permission denied/i);
  await expect(executeSql(asUser(OWNER_ID,`INSERT INTO contests(owner_id,title,game_external_id,game_starts_at) VALUES('${OWNER_ID}','Bypass','401772999',now());`))).rejects.toThrow(/permission denied/i);
  expect(await share(CONTEST_ID,STRANGER_ID,'1')).toBe('');
  expect(await share(CONTEST_ID,OWNER_ID,'999')).toBe('');
  expect(await publish(CONTEST_ID,STRANGER_ID,'1')).toBe('');
 });
 it('shares and publishes multiple boards even with an exhausted revoked paid entitlement',async()=>{
  const first=JSON.parse(await share(CONTEST_ID,OWNER_ID,'1'));
  expect(first.shared).toBe(true); expect(first.share_code).toBe(SHARE_CODE);
  const second=JSON.parse(await share(OPEN_CONTEST_ID,OWNER_ID,'1'));
  expect(second.shared).toBe(true); expect(second.share_code).toBe(OPEN_SHARE_CODE);
  expect(JSON.parse(await share(CONTEST_ID,OWNER_ID,String(first.next_revision)))).toEqual(first);
  await executeSql(asUser(OWNER_ID,`DELETE FROM contests WHERE id='${CONTEST_ID}';`));
  expect(await queryScalar(`SELECT count(*) FROM contests WHERE id='${CONTEST_ID}'`)).toBe('1');
  expect(await publish(CONTEST_ID,OWNER_ID,'1')).toBe('');
  expect(JSON.parse(await publish(CONTEST_ID)).published).toBe(true);
  expect(JSON.parse(await publish(OPEN_CONTEST_ID)).published).toBe(true);
  expect(await historySnapshot()).toBe(baseline);
  expect(await queryScalar(`SELECT count(*) FROM public_board_snapshots WHERE contest_id IN ('${CONTEST_ID}','${OPEN_CONTEST_ID}')`)).toBe('2');
  expect(await queryScalar(`SELECT count(*) FROM square_assignments WHERE contest_id IN ('${CONTEST_ID}','${OPEN_CONTEST_ID}')`)).toBe('200');
  await expect(publish(CONTEST_ID)).rejects.toThrow(/Only a board in preparation/);
  await expect(executeSql(asUser(OWNER_ID,`UPDATE contests SET board_data=jsonb_set(board_data,'{topAxis}','[0,1,2,3,4,5,6,7,8,9]') WHERE id='${CONTEST_ID}';`))).rejects.toThrow(/locked/i);
 });
 it('cannot republish a withdrawn snapshot or clear its original withdrawal record',async()=>{
   const withdrawnId='30000000-0000-4000-8000-000000000033';
   await executeSql(`INSERT INTO contests(id,owner_id,share_code,title,game_external_id,game_starts_at,board_data) VALUES ('${withdrawnId}','${OWNER_ID}','JJJJJ234','Withdrawn snapshot','401772999',now()+interval '1 day',${sqlText(JSON.stringify(publicBoard))}::jsonb)`);
   expect(JSON.parse(await publish(withdrawnId)).published).toBe(true);
   await executeSql(`UPDATE public_board_snapshots SET withdrawn_at=now() WHERE contest_id='${withdrawnId}'`);
   const snapshot=await queryScalar(`SELECT to_jsonb(s)::text FROM public_board_snapshots s WHERE contest_id='${withdrawnId}'`);
   await expect(publish(withdrawnId)).rejects.toThrow(/Only a board in preparation/);
   expect(await queryScalar(`SELECT to_jsonb(s)::text FROM public_board_snapshots s WHERE contest_id='${withdrawnId}'`)).toBe(snapshot);
 });
 it('preserves nullable sales drafts and never invents a purchaser from an allocation label',async()=>{
   const draft='30000000-0000-4000-8000-000000000034';
   const names=[...publicBoard.squares]; names[0]=[];
   const projected={...publicBoard,squares:names,allocationLabels:Array.from({length:100},(_,i)=>i===0?'Family Holding':null)};
   await executeSql(`INSERT INTO contests(id,owner_id,share_code,title,board_data) VALUES ('${draft}','${OWNER_ID}','LLLLL234','No-game draft',${sqlText(JSON.stringify(projected))}::jsonb)`);
   expect(JSON.parse(await share(draft, OWNER_ID,'1')).shared).toBe(true);
   await expect(publish(draft,OWNER_ID,undefined,projected)).rejects.toThrow(/Link a scheduled NFL game/);
   await executeSql(`UPDATE contests SET game_external_id='401772999',game_starts_at=now()+interval '1 day' WHERE id='${draft}'`);
   await expect(publish(draft,OWNER_ID,undefined,projected)).rejects.toThrow(/open-square publication/);
   await executeSql(`SET ROLE service_role; SELECT * FROM gridone_publish_free_board('${draft}','${OWNER_ID}',${await queryScalar(`SELECT revision FROM contests WHERE id='${draft}'`)},${VALID_SIDE_AXIS},${VALID_TOP_AXIS},${sqlText(JSON.stringify(names))}::jsonb,${sqlText(JSON.stringify(projected))}::jsonb,${sqlText(JSON.stringify(matchup))}::jsonb,true);`);
   expect(await queryScalar(`SELECT board->'squares'->0 FROM public_board_snapshots WHERE contest_id='${draft}'`)).toBe('[]');
   expect(await queryScalar(`SELECT count(*) FROM square_assignments WHERE contest_id='${draft}' AND cell_index=0`)).toBe('0');
   expect(await queryScalar(`SELECT count(*) FROM contest_participants WHERE contest_id='${draft}' AND display_name='Family Holding'`)).toBe('0');
 });
 it('uses one same-board publish winner and preserves quarter-specific numbers',async()=>{
   const side = publicBoard.leftAxis, top=publicBoard.topAxis;
   const dynamic={...publicBoard,isDynamic:true,leftAxisByQuarter:{Q1:side,Q2:top,Q3:side,Q4:top},topAxisByQuarter:{Q1:top,Q2:side,Q3:top,Q4:side}};
   await executeSql(`INSERT INTO contests(id,owner_id,share_code,title,game_external_id,game_starts_at,board_data) VALUES ('${dynamicId}','${OWNER_ID}','DDDDD234','Quarter board','401772999',now()+interval '1 day',${sqlText(JSON.stringify(dynamic))}::jsonb)`);
   const revisionBefore=await queryScalar(`SELECT revision FROM contests WHERE id='${dynamicId}'`);
   const results=await Promise.all([publish(dynamicId,OWNER_ID,revisionBefore,dynamic),publish(dynamicId,OWNER_ID,revisionBefore,dynamic)]);
   expect(results.filter(Boolean)).toHaveLength(1);
   expect(JSON.parse(results.find(Boolean)!).published).toBe(true);
   expect(await queryScalar(`SELECT board->>'isDynamic' FROM public_board_snapshots WHERE contest_id='${dynamicId}'`)).toBe('true');
   expect(JSON.parse(await queryScalar(`SELECT board->'topAxisByQuarter' FROM public_board_snapshots WHERE contest_id='${dynamicId}'`))).toEqual(dynamic.topAxisByQuarter);
   expect(await historySnapshot()).toBe(baseline);
 });

});
