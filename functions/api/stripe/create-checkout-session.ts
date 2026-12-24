import type { PagesFunction } from '../../_lib/http';

// New payments are permanently retired. Existing webhook settlement is independent.
export const onRequestPost: PagesFunction = async () => Response.json({
  code: 'CHECKOUT_RETIRED',
  error: 'GridOne is free. No purchase is required.',
}, { status: 410 });
