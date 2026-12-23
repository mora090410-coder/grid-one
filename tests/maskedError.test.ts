import { afterEach, expect, it, vi } from 'vitest';
import { maskedError } from '../functions/_lib/http';
afterEach(() => vi.restoreAllMocks());

it('logs a bounded diagnostic code without database detail or provider data', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const sensitive = 'synthetic-private-label-and-token';
  const response = maskedError('Board creation failed', { code:'23505', message:sensitive, details:sensitive, hint:sensitive });
  expect(response.status).toBe(500);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(JSON.stringify(log.mock.calls)).not.toContain(sensitive);
  expect(JSON.stringify(log.mock.calls)).toContain('23505');
  expect(await response.text()).not.toContain(sensitive);
});
