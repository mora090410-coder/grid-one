import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FamilyWorkspace from '../src/features/family/FamilyWorkspace';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('private family link load failures', () => {
  it.each([
    [403, undefined, 'This family link is no longer active. Ask your organizer for a new link.', false],
    [409, 'BOARD_LOCKED', 'This board is finalized. Contact your organizer for a correction.', false],
    [503, undefined, 'Family editing is temporarily unavailable. Try again.', true],
  ] as const)('gives an actionable message for status %s', async (status, code, message, canRetry) => {
    window.history.replaceState(null, '', '/family#' + 'a'.repeat(64));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({ code }) }));
    render(<FamilyWorkspace />);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(Boolean(screen.queryByRole('button', { name: 'Try again' }))).toBe(canRetry);
  });
});
