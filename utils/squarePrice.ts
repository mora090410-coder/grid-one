/** Parse explicit USD amounts for copy/totals. A join note is not a price. */
export const squarePriceInCents = (price?: string | null): number | null => {
  const match = price?.trim().match(/^\$\s*(\d{1,5})(?:\.(\d{2}))?$/);
  return match ? Number(match[1]) * 100 + Number(match[2] ?? 0) : null;
};

export const hasPositiveSquarePrice = (price?: string | null): boolean =>
  (squarePriceInCents(price) ?? 0) > 0;
