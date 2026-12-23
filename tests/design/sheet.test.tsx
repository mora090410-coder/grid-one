import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Sheet } from '../../src/design/primitives/Sheet';

describe('Sheet', () => {
  it('renders nothing when closed', () => {
    render(<Sheet open={false} onClose={() => {}} title="Find my squares">x</Sheet>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is a labelled modal dialog that focuses itself and closes on Escape', () => {
    const onClose = vi.fn();
    render(<Sheet open onClose={onClose} title="Find my squares"><input aria-label="Name" /></Sheet>);
    const dialog = screen.getByRole('dialog', { name: 'Find my squares' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement === dialog || dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on backdrop click but not on panel click', () => {
    const onClose = vi.fn();
    render(<Sheet open onClose={onClose} title="Preview"><p>body</p></Sheet>);
    fireEvent.click(screen.getByText('body'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('focuses the first focusable element inside the content area, not the header Close button', () => {
    render(<Sheet open onClose={() => {}} title="Find"><input aria-label="Name" /></Sheet>);
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
  });

  it('locks body scroll while open and restores it', () => {
    const { unmount } = render(<Sheet open onClose={() => {}} title="Preview">x</Sheet>);
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('');
  });

  it('returns focus to the trigger that opened it, even when the content autofocuses an input', () => {
    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button onClick={() => setOpen(true)}>Open</button>
          <Sheet open={open} onClose={() => setOpen(false)} title="Find my squares">
            <input aria-label="Name" autoFocus />
          </Sheet>
        </div>
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open' });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

it('makes background branches inert and skips hidden focus targets', () => {
  const {unmount}=render(<div><button data-testid="outside">Outside</button><Sheet open onClose={()=>{}} title="Review"><input hidden aria-label="Hidden"/><input aria-label="Visible"/></Sheet></div>);
  expect(screen.getByTestId('outside')).toHaveAttribute('inert');
  expect(document.activeElement).toBe(screen.getByLabelText('Visible'));
  unmount();
  expect(document.body.style.overflow).toBe('');
});
