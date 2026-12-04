export type TierId = 'free' | 'gameday' | 'org';

export interface Tier {
  id: TierId;
  name: string;
  price: string;
  priceNote: string;
  detail: string;
}

/** Public free-product offer. Historical billing amounts live only in server reconciliation code. */
export const PRICING: readonly Tier[] = [{ id: 'free', name: 'Free', price: '$0', priceNote: 'always', detail: 'Unlimited board sharing and publication without payment' }];

export const PRICING_SENTENCE = 'GridOne is completely free. Create, share and publish as many boards as you need.';

/** Friendly one-line version for the top of the homepage. The exact boundary stays in the FAQ and footer. */
export const MONEY_LINE = 'You collect the money your way. GridOne keeps the board.';

export const MONEY_BOUNDARY = 'GridOne tracks the board. It does not collect square money, hold funds, settle payments, or pay winners.';
