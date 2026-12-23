import { webcrypto } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc }) }));
import { onRequestPost } from '../functions/api/family/seller-link';
const token = 'a'.repeat(64);
const env = { VITE_SUPABASE_URL: 'https://test.supabase.co', VITE_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'server', GUEST_INVITE_SECRET: 'unit-test-only-secret-at-least-32-characters' };
const context = (body: unknown = { action: 'read' }, bearer = token) => ({ env, request: new Request('https://untrusted.example/api/family/seller-link', { method: 'POST', headers: { Authorization: `Bearer ${bearer}` }, body: JSON.stringify(body) }) });
const mockBusiness = (result: unknown) => rpc.mockImplementation(async (name: string) => name === 'gridone_guest_rate_limit' ? { data: true, error: null } : result);
beforeEach(() => { vi.stubGlobal('crypto', webcrypto); vi.resetAllMocks(); mockBusiness({ data: { state: 'active', code: 'b'.repeat(16), availableCount: 3, token_hash: 'private', payment: 'private' } }); });
it('hashes the capability, derives scope only in SQL, and exposes only the public URL', async () => {
 const response = await onRequestPost(context({ action: 'create' }));
 expect(await response.json()).toEqual({ state: 'active', availableCount: 3, url: `/s/${'b'.repeat(16)}` });
 expect(rpc).toHaveBeenCalledWith('gridone_family_seller_link', { p_action: 'create', p_token_hash: expect.stringMatching(/^[a-f0-9]{64}$/) });
 expect(rpc.mock.calls.find(call=>call[0]==='gridone_family_seller_link')![1].p_token_hash).not.toBe(token);
 expect(response.headers.get('Cache-Control')).toBe('no-store'); expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
});
it('rejects caller-selected scope and malformed actions without database access', async () => {
 for (const body of [{ action: 'create', label: 'Other' }, { action: 'create', boardId: 'other' }, { action: 'create', cells: [0] }, { action: 'rotate' }, {}, null]) expect((await onRequestPost(context(body))).status).toBe(400);
 expect((await onRequestPost(context(undefined, 'bad'))).status).toBe(403); expect(rpc).not.toHaveBeenCalled();
});
it.each(['not_created','not_shared','locked','no_available'])('omits even a returned code in %s state', async state => {
 mockBusiness({ data: { state, availableCount: 0, code: 'b'.repeat(16) } });
 expect(await (await onRequestPost(context())).json()).toEqual({ state, availableCount: 0 });
});
it('fails closed for invalid RPC responses', async () => {
 for (const data of [null, { state: 'unexpected', availableCount: 1 }, { state: 'active', availableCount: 1, code: '../private' }, { state: 'active', availableCount: 0, code: 'b'.repeat(16) }, { state: 'locked', availableCount: 101 }]) {
  mockBusiness({ data }); expect((await onRequestPost(context())).status).toBe(503);
 }
});
it('hides authorization and infrastructure details', async () => {
 mockBusiness({ error: { message: 'family_access_denied SQL private' } });
 const denied = await onRequestPost(context()); expect(denied.status).toBe(403); expect(await denied.text()).not.toContain('SQL');
 expect((await onRequestPost({ ...context(), env: { ...env, SUPABASE_SERVICE_ROLE_KEY: undefined } })).status).toBe(503);
});
it('returns a relative same-site path and keeps reads as reads', async () => {
 const result = await (await onRequestPost({ ...context(), env: { ...env, PUBLIC_SITE_URL: 'https://www.getgridone.com/path' } })).json();
 expect(result.url).toBe(`/s/${'b'.repeat(16)}`); expect(rpc.mock.calls.find(call=>call[0]==='gridone_family_seller_link')![1].p_action).toBe('read');
});

it.each(['read','create'])('fails closed for family seller-link %s before accessing the board', async action => {
 rpc.mockResolvedValueOnce({data:true,error:null}).mockResolvedValueOnce({data:false,error:null});
 expect((await onRequestPost(context({action}))).status).toBe(429);
 expect(rpc.mock.calls.map(call=>call[0])).toEqual(['gridone_guest_rate_limit','gridone_guest_rate_limit']);
 expect(rpc.mock.calls.every(call=>/^[a-f0-9]{64}$/.test(call[1].p_key))).toBe(true);
 expect(JSON.stringify(rpc.mock.calls)).not.toContain(token);
 rpc.mockClear();
 rpc.mockResolvedValueOnce({data:null,error:{message:'failed'}});
 expect((await onRequestPost(context({action}))).status).toBe(503);
 expect(rpc.mock.calls.map(call=>call[0])).toEqual(['gridone_guest_rate_limit']);
 rpc.mockClear();
 expect((await onRequestPost({...context({action}),env:{...env,GUEST_INVITE_SECRET:undefined}})).status).toBe(503);
 expect(rpc).not.toHaveBeenCalled();
});
