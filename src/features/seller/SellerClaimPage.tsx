import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Base, CapsuleButton, CapsuleInput, Eyebrow, Glass } from '../../design/primitives';
import { PageMetadata } from '../../../components/seo/PageMetadata';
import GlassGridBackground from '../../design/liquid/GlassGridBackground';
import BoardMap, {type BoardMapState} from '../../design/liquid/BoardMap';
import { hasPositiveSquarePrice } from '../../../utils/squarePrice';
import { MAX_CLAIM, amountOwed, claimedSquaresText, cleanName, gameLine, parseSellerView, rememberBuyer, toggleSquare, type SellerView } from './sellerClaimModel';

const DEAD_LINK = 'This seller link isn’t active. Ask the seller for a new one.';

/** Public page behind a seller's link: pick open squares, type a name, claim. No account. */
export default function SellerClaimPage() {
  const { code = '' } = useParams();
  const validCode = /^[a-f0-9]{16}$/.test(code);
  const [view, setView] = useState<SellerView | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [showTaken, setShowTaken] = useState(true);
  const [uncertain, setUncertain] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(validCode ? '' : DEAD_LINK);
  const [claimed, setClaimed] = useState<{ cells: number[]; name: string } | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);

  async function load(lost: number[] = []) {
    if (!validCode) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/sellers/${code}`, { cache: 'no-store', referrerPolicy: 'no-referrer' });
      if (!response.ok) throw new Error(response.status === 404 ? 'dead' : 'failed');
      const next = parseSellerView(await response.json());
      if (!next) throw new Error('failed');
      if (!mounted.current) return;
      setView(next);
      const taken = lost.filter(index => !next.cells.some(cell => cell.index === index && cell.available));
      if (taken.length) setError(`Someone just grabbed one of those squares. Pick another. No longer open: ${taken.map(i => i + 1).join(', ')}.`);
      // Drop anything someone else claimed meanwhile.
      setSelected((current) => current.filter((index) => next.cells.some((cell) => cell.index === index && cell.available)));
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error && cause.message === 'dead' ? DEAD_LINK : 'Couldn’t load these squares. Check your connection and try again.');
    } finally { if (mounted.current) setBusy(false); }
  }
  useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; }; }, [code]);

  const buyer = cleanName(name);
  const canClaim = Boolean(view?.open && selected.length > 0 && buyer.length >= 1 && buyer.length <= 80 && !busy && !uncertain);

  async function claim(event: React.FormEvent) {
    event.preventDefault();
    if (!view || !canClaim || submitting.current) return;
    submitting.current = true;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/sellers/${code}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', referrerPolicy: 'no-referrer',
        body: JSON.stringify({ cells: selected, name: buyer }),
      });
      const result = await response.json().catch(() => null) as { code?: string; error?: string; cells?: number[]; name?: string } | null;
      if (!response.ok) {
        if (!mounted.current) return;
        if (result?.code === 'SQUARE_TAKEN') { setError('Someone just grabbed one of those squares. Pick another.'); submitting.current = false; setBusy(false); void load(selected); return; }
        if (result?.code === 'BOARD_LOCKED') { setView({ ...view, open: false }); setError(''); return; }
        if (result?.code === 'NAME_MATCHES_SELLER') { setError('Use a buyer name different from the seller’s name. Add a first name or another identifying word.'); return; }
        if (result?.code === 'RATE_LIMITED' || response.status === 429) { setError('Please wait a minute before trying again.'); return; }
        if (response.status >= 500) { setUncertain(true); setError('Claiming is temporarily unavailable. Check the board or contact the organizer before trying again.'); return; }
        setError(response.status === 404 ? DEAD_LINK : 'That didn’t go through. Nothing was claimed. Try again.');
        return;
      }
      const cells = result?.cells;
      const savedName = result?.name;
      if (!Array.isArray(cells) || cells.length !== selected.length || new Set(cells).size !== cells.length || cells.some(index => !selected.includes(index)) || typeof savedName !== 'string' || cleanName(savedName) !== buyer) {
        setUncertain(true); setError('Could not confirm your claim. Check the whole board or contact your seller before trying again.'); return;
      }
      rememberBuyer(view.shareCode, savedName);
      if (mounted.current) setClaimed({ cells, name: savedName });
    } catch {
      if (mounted.current) { setUncertain(true); setError('Could not confirm your claim. Check the whole board or contact your seller before trying again.'); }
    } finally { submitting.current = false; if (mounted.current) setBusy(false); }
  }

  const open = view?.cells.filter((cell) => cell.available) ?? [];
  const boardLink = view ? `/b/${view.shareCode}` : null;
  const hasPrice = hasPositiveSquarePrice(view?.squarePrice);
  const matchup = view ? gameLine(view) : null;

  return <Base kind="dark" theme="liquid" className="g1-page g1-buyer-page"><GlassGridBackground /><PageMetadata title={view ? `${view.label}’s squares | ${view.title}` : 'Pick your squares | GridOne'} description="Pick football squares from a seller and add your name." path={`/s/${code}`} noIndex />
    <main className="g1-buyer-main mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-8 md:py-12">
      {error && (!view || !view.open || open.length === 0 || selected.length === 0) && <p role="alert" className="rounded-control border border-hairline bg-panel p-4 font-ui text-base text-fg">{error}</p>}
      {!view && busy && <p role="status" className="font-ui text-base text-fg-2">Opening the squares…</p>}
      {!view && validCode && !busy && error !== DEAD_LINK && <CapsuleButton onClick={() => { setError(''); void load(); }}>Try again</CapsuleButton>}

      {view && claimed && <section className="g1-buyer-confirmation g1-glass flex flex-col gap-4" aria-labelledby="claimed-heading">
        <Eyebrow>{view.title}</Eyebrow>
        <h1 id="claimed-heading" className="font-display text-[40px] leading-none text-fg">You’re on the board</h1>
        <p className="g1-big-number">{[...claimed.cells].sort((a,b)=>a-b).map(index=>index+1).join(' · ')}</p>
        <p className="font-ui text-[19px] text-fg">{claimedSquaresText(claimed.cells)} {claimed.cells.length === 1 ? 'is' : 'are'} yours.</p>
        <Glass padding="lg" className="flex flex-col gap-2">
          <p className="font-ui text-base text-fg">{hasPrice
            ? `Pay ${view.label} however you usually do. GridOne doesn’t handle money.`
            : 'If you arranged payment separately, follow up with your seller. GridOne doesn’t handle money.'}</p>
          {view.squarePrice && <p className="font-ui text-base text-fg-2">{view.squarePrice} a square</p>}
          {amountOwed(view.squarePrice, claimed.cells.length) && <p className="font-ui text-base font-semibold text-fg">Total: {amountOwed(view.squarePrice, claimed.cells.length)}</p>}
          {view.instructions && <p className="whitespace-pre-wrap break-words font-ui text-base text-fg-2">{view.instructions}</p>}
        </Glass>
        <p className="font-ui text-sm text-fg-2">On game day, open the board on this phone and it goes straight to your squares.</p>
        <CapsuleButton variant="quiet" onClick={() => {setClaimed(null);setSelected([]);void load();}}>Pick another square</CapsuleButton>
        {boardLink && <Link to={boardLink} className="g1-btn-primary inline-flex h-12 items-center justify-center rounded-capsule bg-action px-7 font-ui text-[17px] font-semibold text-action-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-ground">See the whole board</Link>}
      </section>}

      {view && !claimed && <>
        <header className="flex flex-col gap-3">
          <Eyebrow>{view.title}</Eyebrow>
          <h1 className="break-words font-display text-[40px] leading-none text-fg">Pick your squares from {view.label}</h1>
          {matchup && <p className="font-ui text-base text-fg-2">{matchup}</p>}
          {view.squarePrice && <p className="font-ui text-base text-fg">{view.squarePrice} a square</p>}
          {boardLink && <Link to={boardLink} className={open.length === 0 || !view.open ? "g1-btn-primary rounded-capsule bg-action px-7 py-3 text-action-text text-center" : "font-ui text-base text-fg underline underline-offset-4"}>See the whole board</Link>}
        </header>

        {!view.open ? <Glass padding="lg" className="flex flex-col gap-3">
          <p className="font-ui text-base text-fg">The numbers are locked, so claiming is closed.</p>
                  </Glass> : <form onSubmit={claim} className="flex flex-col gap-6">
          <div className="g1-glass g1-buyer-overview" data-g1-blur="true">
            <BoardMap label={`Board map. ${view.label}’s squares are highlighted.`} states={new Map<number,BoardMapState>(view.cells.map(cell=>[cell.index, selected.includes(cell.index) ? 'picked' : cell.available ? 'seller' : 'taken']))}/>
            <div><p>{open.length} available to claim</p><p>Game numbers appear when the organizer locks the board.</p></div>
          </div>
          <div className="flex flex-wrap gap-2 items-center"><p>{view.cells.length - open.length} not open · {open.length} open</p><CapsuleButton type="button" variant="quiet" aria-pressed={!showTaken} onClick={() => setShowTaken(!showTaken)}>Open only</CapsuleButton></div>
          <div role="group" aria-label={`${view.label}’s squares`} className="g1-buyer-tiles grid grid-cols-4 gap-2 sm:grid-cols-5">
            {view.cells.filter(cell => showTaken || cell.available || open.length === 0).map((cell) => {
              const isSelected = selected.includes(cell.index);
              return <button key={cell.index} type="button" data-g1-taken={!cell.available} disabled={!cell.available || busy}
                aria-pressed={cell.available ? isSelected : undefined}
                aria-label={`Square ${cell.index + 1}, ${cell.available ? 'open' : 'unavailable'}`}
                onClick={() => { if (!isSelected && selected.length >= MAX_CLAIM) { setError('Pick up to 10 squares at a time. Remove one to choose another.'); return; } setSelected(current => toggleSquare(current, cell.index)); }}
                className={`g1-buyer-tile g1-fill-cell ${isSelected ? 'g1-cell--picked' : ''} flex min-h-14 flex-col items-center justify-center rounded-control border font-mono tabular-nums transition-[border-color] duration-[var(--g-dur-state)] ease-[var(--g-ease-state)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${isSelected ? 'border-action bg-action text-action-text' : cell.available ? 'border-cell-edge bg-panel text-fg hover:bg-panel-hover' : 'border-cell-edge bg-transparent text-fg-3'}`}>
                <span className="g1-fill" aria-hidden="true" />
                <span data-g1-pick-number aria-hidden="true" className="g1-fill-label text-[18px]">{cell.index + 1}</span>
                <span aria-hidden="true" className="g1-fill-label font-ui text-[12px]">{cell.available ? (isSelected ? 'Picked' : 'Open') : 'Unavailable'}</span>
              </button>;
            })}
          </div>
          {open.length === 0 && <p className="font-ui text-base text-fg-2">None of {view.label}’s squares are available to claim right now.</p>}
          {open.length > 0 && <p className="font-ui text-sm text-fg-2" aria-live="polite">{selected.length ? `${selected.length} picked.` : 'Tap the squares you want.'} Up to {MAX_CLAIM} at a time.</p>}
          {open.length > 0 && <div id="buyer-details" className={`g1-glass g1-buyer-sheet g1-sheen ${selected.length ? 'g1-buyer-sheet--selected' : ''}`} data-g1-blur="true">
          <p className="g1-buyer-summary" aria-live="polite">{selected.length ? claimedSquaresText(selected) : 'Pick a square above'}</p>
          {error && selected.length > 0 && <p role="alert" className="text-tone-cardinal">{error}</p>}
          {amountOwed(view.squarePrice, selected.length) && <p>Total: {amountOwed(view.squarePrice, selected.length)}</p>}
          {view.instructions && <p className="whitespace-pre-wrap break-words">{view.instructions}</p>}
          <CapsuleInput label="Your name, as it shows on the board" value={name} maxLength={80} autoComplete="name" disabled={busy} onChange={(event) => setName(event.target.value)} />
          <CapsuleButton type="submit" size="lg" disabled={!canClaim}>
            {busy && selected.length ? 'Claiming…' : selected.length === 0 ? 'Pick a square above' : selected.length === 1 ? 'Claim my square' : `Claim ${selected.length} squares`}
          </CapsuleButton>
          <p className="g1-label">{hasPrice ? 'Payments stay between people.' : 'No payment through GridOne.'}</p>
          </div>}
          {selected.length > 0 && open.length > 0 && <a href="#buyer-details" className="g1-buyer-continue g1-glass rounded-control p-3 text-center">{selected.length} selected{amountOwed(view.squarePrice, selected.length) ? ` · ${amountOwed(view.squarePrice, selected.length)}` : ''} · Continue</a>}
          <p className="font-ui text-sm text-fg-2">{hasPrice
            ? `You pay ${view.label} directly. GridOne doesn’t handle money.`
            : 'If payment applies, arrange it with your seller. GridOne doesn’t handle money.'}</p>
        </form>}
      </>}
    </main>
  </Base>;
}
