import React, { useEffect, useRef, useState } from 'react';
import { Base, CapsuleButton, Eyebrow, Glass } from '../../design/primitives';
import FamilySellerShareCard from './FamilySellerShareCard';
import { sellerSquareUnsold } from '../../../utils/sellerInventory';

type Availability = 'unspecified' | 'available' | 'unavailable';
interface FamilyCell { index: number; name: string; availability: Availability }
interface FamilyRecord { title: string; revision: number; label: string; cells: FamilyCell[]; canEditAvailability: boolean; shareCode?: string; expiresAt?: string }
const availabilityValues: readonly Availability[] = ['unspecified', 'available', 'unavailable'];
type FamilyResponseCell = { index: number; name: string; availability?: Availability; available?: boolean };

export default function FamilyWorkspace() {
  // Fragments never reach the server. Retaining it lets a family reload its private link.
  const token = useRef(window.location.hash.slice(1));
  const validToken = /^[a-f0-9]{64}$/.test(token.current);
  const [lockedBoard, setLockedBoard] = useState<{ title: string; shareCode?: string } | null>(null);
  const [unsoldOnly, setUnsoldOnly] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [record, setRecord] = useState<FamilyRecord | null>(null);
  const [draft, setDraft] = useState<FamilyCell[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(validToken ? '' : 'This family link is incomplete. Ask your organizer for a new link.');
  const [conflict, setConflict] = useState(false);
  const [retryLoad, setRetryLoad] = useState(true);
  const [saved, setSaved] = useState(false);
  const mounted = useRef(true);
  const submitting = useRef(false);

  async function request(body: unknown): Promise<FamilyRecord> {
    const response = await fetch('/api/family', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token.current}` }, body: JSON.stringify(body), referrerPolicy: 'no-referrer', cache: 'no-store' });
    if (!response.ok) {
      if (response.status === 409) {
        const issue = await response.json().catch(() => null) as { code?: string } | null;
        throw new Error(issue?.code === 'BOARD_LOCKED' ? 'locked' : 'conflict');
      }
      if ([401, 403, 410].includes(response.status)) throw new Error('expired');
      if (response.status >= 500) throw new Error('unavailable');
      throw new Error('failed');
    }
    const next = await response.json() as (Omit<FamilyRecord, 'cells' | 'canEditAvailability'> & { cells: FamilyResponseCell[]; conflict?: boolean }) | null;
    if ((next as { locked?: boolean } | null)?.locked === true) {
      if (mounted.current) setLockedBoard({ title: typeof next?.title === 'string' ? next.title : 'Your board', shareCode: typeof next?.shareCode === 'string' && /^[A-Za-z0-9]{4,32}$/.test(next.shareCode) ? next.shareCode : undefined });
      throw new Error('locked');
    }
    if (next?.conflict === true) throw new Error('conflict');
    if (!next || typeof next.title !== 'string' || typeof next.label !== 'string' || !Number.isSafeInteger(next.revision) || next.revision < 1 || !Array.isArray(next.cells) || next.cells.length < 1 || next.cells.length > 100 || next.cells.some(cell => !cell || !Number.isInteger(cell.index) || cell.index < 0 || cell.index > 99 || typeof cell.name !== 'string' || cell.name.length > 80) || new Set(next.cells.map(cell => cell.index)).size !== next.cells.length) throw new Error('failed');
    const canEditAvailability = next.cells.every(cell => cell.availability !== undefined && availabilityValues.includes(cell.availability));
    if (!canEditAvailability && !next.cells.every(cell => cell.availability === undefined && typeof cell.available === 'boolean')) throw new Error('failed');
    // The hosted RPC reports inferred eligibility only. Never treat it as an explicit availability setting.
    return {
      title: next.title, label: next.label, revision: next.revision, canEditAvailability,
      shareCode: typeof next.shareCode === 'string' && /^[A-Za-z0-9]{4,32}$/.test(next.shareCode) ? next.shareCode : undefined,
      expiresAt: typeof next.expiresAt === 'string' && Number.isFinite(Date.parse(next.expiresAt)) ? next.expiresAt : undefined,
      cells: next.cells.map(({ index, name, availability = 'unspecified' }) => ({ index, name, availability })),
    };
  }
  async function load() {
    if (!validToken) return;
    setBusy(true); setError(''); setSaved(false); setRetryLoad(true);
    try {
      const next = await request({ action: 'read' });
      if (!mounted.current) return;
      setRecord(next); setDraft(next.cells); setConflict(false); setConfirmReload(false); setLockedBoard(null);
    } catch (cause) {
      if (!mounted.current) return;
      const kind = cause instanceof Error ? cause.message : '';
      if (kind === 'locked') {
        setConflict(true);
        setRetryLoad(false);
        setError('This board is finalized. Contact your organizer for a correction.');
      } else if (kind === 'expired') {
        setConflict(true);
        setRetryLoad(false);
        setError('This family link is no longer active. Ask your organizer for a new link.');
      } else if (kind === 'unavailable') {
        setError('Family editing is temporarily unavailable. Try again.');
      } else {
        setError('Could not open this family board. Check your connection or ask your organizer for a current link.');
      }
    } finally { if (mounted.current) setBusy(false); }
  }
  useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; }; }, []);

  const changes = draft.filter(cell => {
    const previous = record?.cells.find(item => item.index === cell.index);
    return previous && (cell.name.trim() !== previous.name || cell.availability !== previous.availability);
  }).map(cell => ({ ...cell, name: cell.name.trim() }));
  useEffect(() => {
    if (!changes.length) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changes.length]);
  useEffect(() => {
    if (!record || busy || conflict || changes.length || lockedBoard) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [record?.revision, busy, conflict, changes.length, lockedBoard]);
  const invalid = changes.some(cell => cell.name.trim().length > 80);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!record || submitting.current || busy || conflict || invalid || changes.length === 0) return;
    submitting.current = true;
    setBusy(true); setError(''); setSaved(false);
    try {
      const next = await request({ action: 'edit', revision: record.revision, changes });
      if (!mounted.current) return;
      setRecord(next); setDraft(next.cells); setSaved(true);
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof Error && cause.message === 'conflict') {
        setConflict(true); setError('The board changed while you were editing. Your entries are still here. Reload the latest board before making another change.');
      } else if (cause instanceof Error && cause.message === 'locked') {
        setConflict(true); setError('This board has been finalized. Your entries are still here. Contact your organizer to request a correction.');
      } else if (cause instanceof Error && cause.message === 'expired') {
        setConflict(true); setError('This link can no longer edit these squares. Your entries are still here. Ask your organizer for a current link.');
      } else { setConflict(true); setError('Could not save changes or confirm their status. Your entries are still here. Check the latest board before retrying.'); }
    } finally { submitting.current = false; if (mounted.current) setBusy(false); }
  }
  async function reviewLatest() {
    if (!record || busy) return;
    setBusy(true);
    try {
      const latest = await request({ action: 'read' });
      if (!mounted.current) return;
      const same = (a: FamilyCell | undefined, b: FamilyCell | undefined) => Boolean(a && b && a.index === b.index && a.name.trim() === b.name.trim() && a.availability === b.availability);
      const original = new Map(record.cells.map(cell => [cell.index, cell]));
      const remote = new Map(latest.cells.map(cell => [cell.index, cell]));
      if (!record.canEditAvailability || latest.label !== record.label || latest.canEditAvailability !== record.canEditAvailability || latest.cells.length !== record.cells.length || latest.cells.some(cell => !original.has(cell.index)) || changes.some(cell => !same(remote.get(cell.index),original.get(cell.index)) && !same(remote.get(cell.index),cell))) {
        setError('Some of your squares changed while you were editing. Your entries are still here. Review with the organizer or discard and reload.'); setConfirmReload(true); return;
      }
      const local = new Map(changes.map(cell => [cell.index, cell]));
      setRecord(latest);
      setDraft(latest.cells.map(cell => local.get(cell.index) ?? cell));
      setConflict(false); setConfirmReload(false);
      setError('Latest squares checked. Review your remaining changes before saving.');
    } catch {
      if (mounted.current) setError('Could not check the latest board. Your entries are still here.');
    } finally { if (mounted.current) setBusy(false); }
  }
  const edit = (index: number, patch: Partial<FamilyCell>) => { setSaved(false); setDraft(current => current.map(cell => cell.index === index ? { ...cell, ...patch } : cell)); };

  return <Base kind="cream"><main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8 md:px-6 md:py-12">
    <header className="flex flex-col gap-3"><Eyebrow>Family board</Eyebrow><h1 className="break-words font-display text-[40px] leading-none text-fg">{lockedBoard?.title || record?.title || 'Your assigned squares'}</h1>
      <p className="font-ui text-base text-fg-2">Keep this private link within your family. It allows changes to your assigned squares.</p>
    </header>
    {error && (!record || lockedBoard) && <p role="alert" className="rounded-control border border-hairline bg-panel p-4 font-ui text-base text-fg">{error}</p>}
    {!record && busy && <p role="status" className="font-ui text-base text-fg-2">Opening your squares…</p>}
    {!record && validToken && retryLoad && !busy && <CapsuleButton onClick={() => void load()}>Try again</CapsuleButton>}
    {(lockedBoard?.shareCode || record?.shareCode) && <a href={`/b/${lockedBoard?.shareCode || record?.shareCode}`} className="underline">View full board</a>}
    {record?.expiresAt && <p>Private link expires <time dateTime={record.expiresAt}>{new Date(record.expiresAt).toLocaleString()}</time>.</p>}
    {record && !lockedBoard && <FamilySellerShareCard token={token.current} revision={record.revision} boardTitle={record.title} disabled={busy || conflict || changes.length > 0} />}
    {record && !lockedBoard && <form onSubmit={save} className="flex flex-col gap-6">
      <Glass padding="lg" className="flex flex-col gap-3"><h2 className="font-display text-[32px] text-fg">Your {draft.length} {draft.length === 1 ? 'square' : 'squares'}</h2>
        <p className="break-words font-ui text-base text-fg">Responsible family: {record.label}</p>
        <p className="font-ui text-sm text-fg-2">These are your squares. Add each buyer’s name as you sell. Collect the money yourself, outside GridOne.</p>
      </Glass>
      <p>{draft.filter(cell => !sellerSquareUnsold(cell.name.trim() ? [cell.name.trim()] : [], record.label)).length} names recorded of {draft.length}</p>
      <label><input type="checkbox" checked={unsoldOnly} onChange={event => setUnsoldOnly(event.target.checked)} /> Unsold only</label>
      <ul className="flex flex-col gap-3">{draft.filter(cell => !unsoldOnly || sellerSquareUnsold(cell.name.trim() ? [cell.name.trim()] : [], record.label)).map(cell => <li key={cell.index} className="rounded-card border border-hairline bg-panel p-4">
        <p className="mb-3 font-mono text-sm text-fg-2">Square {cell.index + 1}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex min-w-0 flex-col gap-2 font-ui text-sm text-fg">Name on square {cell.index + 1}
            <input value={cell.name} maxLength={80} disabled={busy || conflict} onChange={event => edit(cell.index, { name: event.target.value })} className="min-h-11 w-full rounded-control border border-hairline bg-panel px-3 text-base text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action" />
          </label>
          {record.canEditAvailability && !sellerSquareUnsold(cell.name.trim() ? [cell.name.trim()] : [], record.label) && <CapsuleButton type="button" variant="quiet" disabled={busy || conflict} onClick={() => edit(cell.index, { name: '', availability: 'available' })}>Release square {cell.index + 1} back for sale</CapsuleButton>}
          {record.canEditAvailability && <label className="flex min-w-0 flex-col gap-2 font-ui text-sm text-fg">Availability for square {cell.index + 1}
            <select value={cell.availability} disabled={busy || conflict} onChange={event => edit(cell.index, { availability: event.target.value as Availability })} className="min-h-11 w-full rounded-control border border-hairline bg-panel px-3 text-base text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">
              <option value="unspecified">Not specified</option><option value="available">Available</option><option value="unavailable">Not available</option>
            </select>
          </label>}
        </div>
        {cell.availability === 'available' && !sellerSquareUnsold(cell.name.trim() ? [cell.name.trim()] : [], record.label) && <p className="mt-3 font-ui text-sm text-fg-2">A buyer name is recorded. Your buyer link cannot replace it. Clear the name only if this square is yours to sell again.</p>}
      </li>)}</ul>
      <p className="font-ui text-sm text-fg-2">Everyone with the board link sees these names. {record.canEditAvailability
        ? 'Mark a square available only if you still have it to sell.'
        : 'Clear a name only if the square should be available to buyers again.'}</p>
      {saved && <p role="status" className="font-ui text-base text-fg">Changes saved.</p>}
      <div className="sticky bottom-2 z-10 flex flex-wrap gap-3 rounded-card bg-panel p-3 border border-hairline">{error && <p role="alert" className="w-full text-sm text-tone-cardinal">{error}</p>}<span className="self-center">{changes.length} unsaved</span><CapsuleButton type="submit" disabled={busy || conflict || invalid || !changes.length}>{busy ? 'Saving…' : 'Save changes'}</CapsuleButton>
        {conflict && <CapsuleButton type="button" variant="quiet" disabled={busy} onClick={() => void reviewLatest()}>Check latest and keep my edits</CapsuleButton>}
        {conflict && <CapsuleButton type="button" variant="quiet" disabled={busy} onClick={() => setConfirmReload(true)}>Reload latest</CapsuleButton>}
      {confirmReload && <div role="region" aria-label="Reload review">This replaces your unsaved entries. <CapsuleButton type="button" variant="quiet" onClick={() => void load()}>Discard edits and reload</CapsuleButton><CapsuleButton type="button" variant="quiet" onClick={() => setConfirmReload(false)}>Keep my entries</CapsuleButton></div>}
      </div>
    </form>}
  </main></Base>;
}
