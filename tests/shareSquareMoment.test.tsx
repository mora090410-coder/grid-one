import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ShareSquareMoment from '../src/features/viewer/personal/ShareSquareMoment';

const moment = {url:'https://www.getgridone.com/b/EDQBL2HU',detail:'MIA 0 × CHI 7',period:' (Q2)',text:'My GridOne squares: MIA 0 × CHI 7'};
const shareButton = () => screen.getByRole('button', { name:'Share my squares' });
const configure = (share?: ReturnType<typeof vi.fn>, writeText?: ReturnType<typeof vi.fn>) => {
  vi.stubGlobal('navigator', {share, clipboard:writeText ? {writeText} : undefined});
  render(<ShareSquareMoment moment={moment} indices={[8]} />);
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('share my squares', () => {
  it('uses native share with just the public URL and message', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    configure(share);
    fireEvent.click(shareButton());
    expect(share).toHaveBeenCalledWith({title:'My GridOne squares',text:moment.text,url:moment.url});
    expect(screen.getByRole('link', {name:'Start a free board'}).getAttribute('href')).toBe('/create?from=board_link');
  });
  it('copies the complete message if native share is unavailable', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    configure(undefined,writeText);
    fireEvent.click(shareButton());
    await waitFor(()=>expect(screen.getByRole('status').textContent).toBe('Message copied.'));
    expect(writeText).toHaveBeenCalledWith(moment.text+'\n'+moment.url);
  });
  it('offers a manual copy when sharing and clipboard are unavailable', async () => {
    configure();
    fireEvent.click(shareButton());
    expect((await screen.findByRole('textbox', {name:'Copy your game-day message'}) as HTMLTextAreaElement).value).toBe(moment.text+'\n'+moment.url);
  });
  it('does not copy after a user cancels native sharing', async () => {
    const writeText = vi.fn();
    configure(vi.fn().mockRejectedValue(new DOMException('Share canceled', 'AbortError')),writeText);
    fireEvent.click(shareButton());
    await Promise.resolve();
    expect(writeText).not.toHaveBeenCalled();
  });
});
