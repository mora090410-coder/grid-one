type Square = { index: number; top: number | null; left: number | null };
const digit = (value: number | null): value is number =>
  value !== null && Number.isInteger(value) && value >= 0 && value <= 9;

export function buildSquareMoment(input: {
  code: string; origin: string; squares: Square[];
  teams: { top: string; left: string }; digitsReady: boolean; period?: string;
}) {
  if (!/^[A-Za-z0-9]{8}$/.test(input.code) || !input.squares.length) return null;
  const url = new URL('/b/' + input.code.toUpperCase(), input.origin).href;
  const shown = input.squares.slice(0, 3);
  const numbered = input.digitsReady && shown.every(s => digit(s.top) && digit(s.left));
  const positions = shown.map(s => numbered
    ? `${input.teams.top} ${s.top} × ${input.teams.left} ${s.left}`
    : `#${s.index + 1}`);
  const extra = input.squares.length - shown.length;
  const detail = positions.join(' · ') + (extra ? ` +${extra} more` : '');
  const period = numbered && input.period ? ` (${input.period})` : '';
  return { url, detail, period, text: `My GridOne squares${period}: ${detail}\nFind yours on the board.` };
}
