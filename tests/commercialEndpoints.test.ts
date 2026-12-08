import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as activateBoard } from '../functions/api/pools/activate';
import { onRequestPost as createCheckout } from '../functions/api/stripe/create-checkout-session';
import { onRequestGet as billingStatus } from '../functions/api/billing/status';
import { onRequestPost as stripeWebhook } from '../functions/api/stripe/webhook';

const mocks = vi.hoisted(() => {
  const clients: any[] = []; const stripeInstances: any[] = [];
  const createClient = vi.fn(() => { const c = clients.shift(); if (!c) throw new Error('No scripted Supabase client'); return c; });
  const Stripe = vi.fn(function () { const s = stripeInstances.shift(); if (!s) throw new Error('No scripted Stripe instance'); return s; });
  (Stripe as any).createFetchHttpClient = vi.fn(() => ({}));
  return { clients, stripeInstances, createClient, Stripe };
});
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
vi.mock('stripe', () => ({ default: mocks.Stripe }));
const env = {
  VITE_SUPABASE_URL: 'https://project.supabase.co', VITE_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key', STRIPE_SECRET_KEY: 'stripe-secret', STRIPE_WEBHOOK_SECRET: 'webhook-secret',
  STRIPE_GAMEDAY_PRICE_ID: 'price_gameday', STRIPE_ORG_PRICE_ID: 'price_org', PUBLIC_SITE_URL: 'https://www.getgridone.com', PAID_SIGNUP_ENABLED: 'true',
};
const request = (body: object) => new Request('https://example.test/api/stripe/create-checkout-session', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer access-token' }, body: JSON.stringify(body),
});
const adminClient = (results: any[] = [], rpcResults: any[] = []) => ({
  from: vi.fn(() => {
    const terminal = () => Promise.resolve(results.shift() || { data: null, error: null });
    const chain: any = { select: vi.fn(() => chain), eq: vi.fn(() => chain), in: vi.fn(() => chain), order: vi.fn(() => chain),
      limit: vi.fn(() => chain), update: vi.fn(() => chain), maybeSingle: vi.fn(terminal),
      then: (accept: any, reject: any) => terminal().then(accept, reject) };
    return chain;
  }),
  rpc: vi.fn(async (_name: string, _args: any) => rpcResults.shift() || { data: null, error: null }),
});
const stripeInstance = (tier = 'gameday', amount = tier === 'org' ? 7900 : 999) => ({
  prices: { retrieve: vi.fn(async () => ({ id: `price_${tier}`, active: true, type: 'one_time', unit_amount: amount, currency: 'usd', product: `prod_${tier}` })) },
  checkout: { sessions: { retrieve: vi.fn(), create: vi.fn(async (_params: any, _options?: any) => ({ id: `cs_${tier}`, url: `https://checkout.stripe.test/${tier}`, expires_at: 1790000000 })), expire: vi.fn(), listLineItems: vi.fn() } },
  webhooks: { constructEventAsync: vi.fn() },
});
beforeEach(() => { mocks.clients.length = 0; mocks.stripeInstances.length = 0; vi.clearAllMocks(); });

describe.sequential('retired activation endpoint', () => {
  it('returns 410 without authentication/database access', async () => {
    const response = await activateBoard({ request: request({ contestId: 'board-1' }), env });
    expect(response.status).toBe(410);
    expect(await response.json()).toMatchObject({ code: 'PUBLISH_IS_ALLOWANCE_BOUNDARY' });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});
describe('retired checkout session endpoint', () => {
  it.each([{}, env, { ...env, PAID_SIGNUP_ENABLED: 'false', CHECKOUT_SMOKE_CONTEST_IDS: 'board-1' }])(
    'rejects new checkout regardless of configuration', async config => {
      const response = await createCheckout({ request: request({ contestId: 'board-1', tier: 'org' }), env: config });
      expect(response.status).toBe(410);
      expect(await response.json()).toMatchObject({ code: 'CHECKOUT_RETIRED' });
      expect(mocks.createClient).not.toHaveBeenCalled();
      expect(mocks.Stripe).not.toHaveBeenCalled();
    });
});
describe.sequential('billing status endpoint', () => {
  it('returns allowance, organization and canonical payment summary', async () => {
    mocks.clients.push({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }, adminClient([
      { data: { id: '44444444-4444-4444-8444-444444444444', contest_id: 'board-1', season_year: 2026, status: 'paid', price_cents: 6901, credit_cents: 999, organization_display_name: 'Ravens Club' } },
      { data: { id: 'e', status: 'active', tier: 'org', boards_allowance: 50, organization_display_name: 'Ravens Club' } }, { count: 7 },
    ]));
    const response = await billingStatus({ request: new Request('https://example.test/api/billing/status?order=44444444-4444-4444-8444-444444444444', { headers: { Authorization: 'Bearer token' } }), env });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tier: 'org', allowance: 50, used: 7, remaining: 43, organizationDisplayName: 'Ravens Club',
      entitlementStatus: 'active', orderStatus: 'paid', paymentConfirmed: true, contestId: 'board-1', amountPaidCents: 6901, creditCents: 999 });
  });
});
const webhookRequest = () => new Request('https://example.test/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': 'valid-signature' }, body: '{}' });
const legacyEvent = (tier: string) => ({ id: `evt_${tier}`, type: 'checkout.session.completed', data: { object: {
  id: `cs_${tier}`, payment_status: 'paid', client_reference_id: `order-${tier}`, metadata: { order_id: `order-${tier}`, tier }, payment_intent: `pi_${tier}`, customer: `cus_${tier}`,
} } });
describe.sequential('Stripe webhook price map', () => {
  it.each(['gameday', 'org'])('preserves verified old full-price %s fulfillment', async tier => {
    const amount = tier === 'org' ? 7900 : 999; const stripe = stripeInstance(tier);
    stripe.webhooks.constructEventAsync.mockResolvedValue(legacyEvent(tier));
    stripe.checkout.sessions.listLineItems.mockResolvedValue({ data: [{ price: { id: `price_${tier}` }, amount_total: amount, currency: 'usd' }] });
    const admin = adminClient([], [{ data: [{ outcome: 'fulfilled' }] }]); mocks.stripeInstances.push(stripe); mocks.clients.push(admin);
    const response = await stripeWebhook({ request: webhookRequest(), env });
    expect(response.status).toBe(200); expect(await response.text()).toBe('Fulfilled.');
    expect(admin.rpc).toHaveBeenCalledWith('gridone_fulfill_checkout_v2', expect.objectContaining({ p_price_id: `price_${tier}`, p_price_cents: amount, p_order_id: `order-${tier}` }));
  });
  it.each([
    ['gameday', 'price_unknown', 999, 'usd'], ['gameday', 'price_gameday', 7900, 'usd'],
    ['gameday', 'price_gameday', 999, 'cad'], ['org', 'price_gameday', 999, 'usd'],
  ])('rejects legacy mismatch %s %s %s %s', async (tier, price, amount, currency) => {
    const stripe = stripeInstance(); stripe.webhooks.constructEventAsync.mockResolvedValue(legacyEvent(String(tier)));
    stripe.checkout.sessions.listLineItems.mockResolvedValue({ data: [{ price: { id: price }, amount_total: amount, currency }] }); mocks.stripeInstances.push(stripe);
    expect(await (await stripeWebhook({ request: webhookRequest(), env })).text()).toBe('Ignored checkout price mismatch.');
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
  it.each(['valid', 'owner', 'season', 'product', 'amount', 'currency', 'quantity', 'session-total', 'source-missing'])('verifies v3 credited payment: %s', async variation => {
    const stripe = stripeInstance('org');
    const order = { id: 'order-org', owner_id: 'user-1', contest_id: 'board-1', season_year: 2026, target_tier: 'org', price_id: 'price_org', price_cents: 6901,
      currency: 'usd', credit_cents: 999, credit_source_order_id: variation === 'source-missing' ? null : 'source', billing_version: 3, stripe_checkout_session_id: 'cs_org' };
    const event: any = legacyEvent('org');
    Object.assign(event.data.object, { amount_subtotal: 6901, amount_total: variation === 'session-total' ? 7900 : 6901, currency: 'usd', metadata: {
      order_id: 'order-org', billing_version: '3', tier: 'org', owner_id: variation === 'owner' ? 'other' : 'user-1', contest_id: 'board-1', season: variation === 'season' ? '2025' : '2026',
    } });
    stripe.webhooks.constructEventAsync.mockResolvedValue(event);
    stripe.checkout.sessions.listLineItems.mockResolvedValue({ data: [{
      price: { id: 'price_inline', type: 'one_time', unit_amount: 6901, product: variation === 'product' ? 'prod_other' : 'prod_org' }, quantity: variation === 'quantity' ? 2 : 1,
      amount_subtotal: 6901, amount_total: variation === 'amount' ? 1 : 6901, currency: variation === 'currency' ? 'cad' : 'usd',
    }] });
    const admin = adminClient([{ data: order }], [{ data: [{ outcome: 'fulfilled' }] }]); mocks.clients.push(admin); mocks.stripeInstances.push(stripe);
    const response = await stripeWebhook({ request: webhookRequest(), env });
    expect(response.status).toBe(200);
    if (variation === 'valid') {
      expect(await response.text()).toBe('Fulfilled.');
      expect(admin.rpc).toHaveBeenCalledWith('gridone_fulfill_checkout_v2', expect.objectContaining({ p_price_id: 'price_org', p_price_cents: 6901 }));
    } else expect(admin.rpc).not.toHaveBeenCalled();
  });
});
