import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FamilyWorkspace from '../src/features/family/FamilyWorkspace';

const token = 'a'.repeat(64);
const record = { title: 'Baseball board', revision: 3, label: 'Anthony', cells: [{ index: 12, name: 'Anthony', availability: 'unspecified' }, { index: 13, name: 'Bill W', availability: 'available' }] };
const http = (body: unknown, init: { ok?: boolean; status?: number } = {}) => ({ ok: init.ok ?? true, status: init.status ?? 200, json: async () => body });
const familyFetcher = (...results: Array<ReturnType<typeof http> | Error>) => {
  const queue = [...results];
  return vi.fn(async (url: string) => {
    if (url === '/api/family/seller-link') return http({ state: 'not_shared', availableCount: 0 });
    if (url === '/api/family/guest-link') return http({ code: 'SHARING_UNAVAILABLE' }, { ok: false, status: 404 });
    const next = queue.shift();
    if (next instanceof Error) throw next;
    if (!next) throw new Error('Unexpected family request');
    return next;
  });
};
const familyCalls = (fetcher: ReturnType<typeof vi.fn>) => fetcher.mock.calls.filter(call => call[0] === '/api/family');
afterEach(() => { vi.unstubAllGlobals(); window.location.hash = ''; });
describe('FamilyWorkspace', () => {
  it('loads only assigned squares and saves explicit changes with revision and private bearer token', async () => {
    window.location.hash = token;
    const fetcher = familyFetcher(http(record), http({ ...record, revision: 4 }));
    vi.stubGlobal('fetch', fetcher);
    render(<FamilyWorkspace />);
    expect(await screen.findByRole('heading', { name: 'Your 2 squares' })).toBeInTheDocument();
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Name on square 13'), { target: { value: 'Bill W' } });
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(familyCalls(fetcher)).toHaveLength(2));
    expect(familyCalls(fetcher)[1][1].headers.Authorization).toBe(`Bearer ${token}`);
    expect(JSON.parse(familyCalls(fetcher)[1][1].body)).toEqual({ action: 'edit', revision: 3, changes: [{ index: 12, name: 'Bill W', availability: 'unspecified' }] });
    expect(await screen.findByText('Changes saved.')).toBeInTheDocument();
  });
  it('opens and saves names against the hosted boolean response without offering unsupported availability edits', async () => {
    window.location.hash = token;
    const hosted = { ...record, cells: [
      { index: 12, name: 'Anthony', available: true },
      { index: 13, name: 'Bill W', available: false },
    ] };
    const fetcher = familyFetcher(http(hosted), http({
      ...hosted, revision: 4, cells: [{ index: 12, name: 'QA Family Edit', available: false }, hosted.cells[1]],
    }));
    vi.stubGlobal('fetch', fetcher);
    render(<FamilyWorkspace />);
    await screen.findByRole('heading', { name: 'Your 2 squares' });
    expect(screen.queryByRole('combobox', { name: /availability/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Clear a name only if the square should be available to buyers again/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name on square 13'), { target: { value: 'QA Family Edit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved.')).toBeInTheDocument();
    expect(screen.getByLabelText('Name on square 13')).toHaveValue('QA Family Edit');
    expect(JSON.parse(familyCalls(fetcher)[1][1].body)).toEqual({
      action: 'edit', revision: 3, changes: [{ index: 12, name: 'QA Family Edit', availability: 'unspecified' }],
    });
  });

  it('does not treat a hosted conflict returned with HTTP 200 as a saved edit', async () => {
    window.location.hash = token;
    const hosted = { ...record, cells: [{ index: 12, name: 'Anthony', available: true }] };
    vi.stubGlobal('fetch', familyFetcher(http(hosted), http({ ...hosted, revision: 4, conflict: true })));
    render(<FamilyWorkspace />);
    await screen.findByRole('heading', { name: 'Your 1 square' });
    fireEvent.change(screen.getByLabelText('Name on square 13'), { target: { value: 'QA Pending' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('board changed');
    expect(screen.getByLabelText('Name on square 13')).toHaveValue('QA Pending');
    expect(screen.queryByText('Changes saved.')).not.toBeInTheDocument();
  });

  it('retains typed names after conflicts and requires an explicit reload', async () => {
    window.location.hash = token;
    vi.stubGlobal('fetch', familyFetcher(http(record), http({ error: 'REVISION_CONFLICT' }, { ok: false, status: 409 })));
    render(<FamilyWorkspace />);
    await screen.findByRole('heading', { name: 'Your 2 squares' });
    fireEvent.change(screen.getByLabelText('Name on square 13'), { target: { value: 'Bill W' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('board changed');
    expect(screen.getByLabelText('Name on square 13')).toHaveValue('Bill W');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reload latest' })).toBeInTheDocument();
  });
  it('checks latest after conflict and retains nonoverlapping edits without writing automatically', async () => {
    window.location.hash = token;
    const latest = { ...record, revision: 4, cells: [record.cells[0], { ...record.cells[1], name: 'New buyer' }] };
    const fetcher = familyFetcher(http(record), http({ code: 'REVISION_CONFLICT' }, { ok: false, status: 409 }), http(latest));
    vi.stubGlobal('fetch', fetcher);
    render(<FamilyWorkspace />);
    await screen.findByRole('heading', { name: 'Your 2 squares' });
    fireEvent.change(screen.getByLabelText('Name on square 13'), { target: { value: 'Maria' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Check latest and keep my edits' }));
    await screen.findByText(/Latest squares checked/);
    expect(screen.getByLabelText('Name on square 13')).toHaveValue('Maria');
    expect(screen.getByLabelText('Name on square 14')).toHaveValue('New buyer');
    expect(familyCalls(fetcher)).toHaveLength(3);
    expect(JSON.parse(familyCalls(fetcher)[2][1].body)).toEqual({ action: 'read' });
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  });

  it('retains edits after a network failure and does not automatically retry', async () => {
    window.location.hash = token;
    const fetcher = familyFetcher(http(record), new Error('offline'));
    vi.stubGlobal('fetch', fetcher);
    render(<FamilyWorkspace />);
    await screen.findByRole('heading', { name: 'Your 2 squares' });
    fireEvent.change(screen.getByLabelText('Name on square 13'), { target: { value: 'Maria' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save changes');
    expect(screen.getByLabelText('Name on square 13')).toHaveValue('Maria');
    expect(familyCalls(fetcher)).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it('releases a sold square with one atomic name and availability edit', async () => {
    window.location.hash = token;
    const fetcher = familyFetcher(http(record), http({ ...record, revision: 4, cells: [record.cells[0], { index: 13, name: '', availability: 'available' }] }));
    vi.stubGlobal('fetch', fetcher);
    render(<FamilyWorkspace />);
    await screen.findByRole('heading', { name: 'Your 2 squares' });
    fireEvent.click(screen.getByRole('button', { name: 'Release square 14 back for sale' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved.')).toBeInTheDocument();
    expect(JSON.parse(familyCalls(fetcher)[1][1].body).changes).toEqual([{ index: 13, name: '', availability: 'available' }]);
  });

  it('renders a locked public destination without showing editable family names', async () => {
    window.location.hash = token;
    vi.stubGlobal('fetch', familyFetcher(http({ locked: true, title: 'Board', shareCode: 'ABCDEFGH' })));
    render(<FamilyWorkspace />);
    expect(await screen.findByRole('link', { name: 'View full board' })).toHaveAttribute('href','/b/ABCDEFGH');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('rejects malformed responses without rendering editable squares', async () => {
    window.location.hash = token;
    vi.stubGlobal('fetch', familyFetcher(http({ ...record, cells: [{ index: 200, name: 'Bad', availability: 'unspecified' }] })));
    render(<FamilyWorkspace />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('saves one blank allocation without requiring invented names on other allocations', async () => {
    window.location.hash = token;
    const blank = { ...record, cells: record.cells.map(cell => ({ ...cell, name: '' })) };
    const fetcher = familyFetcher(http(blank), http({ ...blank, revision: 4, cells: [{ ...blank.cells[0], name: 'Bill W' }, blank.cells[1]] }));
    vi.stubGlobal('fetch', fetcher);
    render(<FamilyWorkspace />);
    await screen.findByRole('heading', { name: 'Your 2 squares' });
    fireEvent.change(screen.getByLabelText('Name on square 13'), { target: { value: 'Bill W' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(familyCalls(fetcher)).toHaveLength(2));
    expect(JSON.parse(familyCalls(fetcher)[1][1].body).changes).toEqual([{ index: 12, name: 'Bill W', availability: 'unspecified' }]);
  });

  it('does not send invalid links to the API', () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    render(<FamilyWorkspace />);
    expect(screen.getByRole('alert')).toHaveTextContent('Ask your organizer');
    expect(fetcher).not.toHaveBeenCalled();
  });

});
