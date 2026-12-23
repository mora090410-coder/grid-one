import React, { useRef, useState } from 'react';
import { Glass, Eyebrow, CapsuleButton, CapsuleInput } from '../../../design/primitives';
import type { EntryMeta } from '../../../../types';

type Paid = EntryMeta['paid_status'];

export interface RangeAssignInput {
  name: string;
  seller: string;
  paid: Paid;
}

export interface RangeAssignBarProps {
  count: number;
  /** How many of the selected squares already carry a name. */
  namedCount?: number;
  isPublished: boolean;
  busy: boolean;
  onApply: (input: RangeAssignInput) => void;
  onClear: () => void;
  /** Escape inside the bar leaves select mode, same as Escape on a square. */
  onExitSelectMode?: () => void;
}

const PAID_OPTIONS: { value: Paid; label: string }[] = [
  { value: 'unknown', label: 'Not asked yet' },
  { value: 'unpaid', label: 'Unpaid' },
  { value: 'paid', label: 'Paid' },
];

const DRAFT_HELP = 'Tap squares to select them, or drag across a block.';
const PUBLISHED_HELP = 'Only OPEN squares can be selected. Sold squares and axis digits do not change.';

/** Inline bar for labelling every selected square at once. */
export default function RangeAssignBar({
  count,
  namedCount = 0,
  isPublished,
  busy,
  onApply,
  onClear,
  onExitSelectMode,
}: RangeAssignBarProps) {
  const [name, setName] = useState('');
  const [paid, setPaid] = useState<Paid>('unknown');
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const canApply = name.trim().length > 0 && name.trim().length <= 80 && !busy;

  const onPaymentKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, position: number) => {
    const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    if (!back && !forward) return;
    event.preventDefault();
    const step = back ? -1 : 1;
    const next = (position + step + PAID_OPTIONS.length) % PAID_OPTIONS.length;
    setPaid(PAID_OPTIONS[next].value);
    radioRefs.current[next]?.focus();
  };

  return (
    <Glass
      id="allocation-editor"
      role="group"
      aria-label="Assign selected squares"
      className="flex flex-col gap-4 sm:sticky sm:bottom-2 sm:z-10 sm:max-h-[45dvh] sm:overflow-y-auto sm:overscroll-contain"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !onExitSelectMode) return;
        event.preventDefault();
        onExitSelectMode();
      }}
    >
      <form className="flex flex-col gap-3" onSubmit={event => { event.preventDefault(); if (canApply) onApply({ name: name.trim(), seller: '', paid }); }}>
      <div className="sm:sticky sm:top-0 sm:z-10 -mt-1 flex flex-wrap items-center justify-between gap-1 bg-panel py-2">
        <div aria-live="polite">
          <h2 className="font-ui text-lg font-medium">Allocate squares</h2>
          <Eyebrow>{count} selected</Eyebrow>
        </div>
        {onExitSelectMode && <CapsuleButton variant="quiet" type="button" onClick={onExitSelectMode}>Exit selection</CapsuleButton>}
      </div>
      <CapsuleInput
        label="Name for these squares"
        maxLength={80}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      {!isPublished && (
        <div className="flex flex-col gap-2">
          <span className="font-ui text-[14px] text-fg-2">Payment</span>
          <div role="radiogroup" aria-label="Payment" className="flex flex-wrap gap-2">
            {PAID_OPTIONS.map((option, position) => (
              <button
                key={option.value}
                ref={(node) => { radioRefs.current[position] = node; }}
                type="button"
                role="radio"
                aria-checked={paid === option.value}
                tabIndex={paid === option.value ? 0 : -1}
                onClick={() => setPaid(option.value)}
                onKeyDown={(event) => onPaymentKeyDown(event, position)}
                className="group min-h-11 min-w-11 px-3 rounded-capsule inline-flex items-center gap-2 border border-hairline font-ui text-base text-fg aria-checked:border-fg aria-checked:bg-fg aria-checked:text-ground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              >
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full border border-current group-aria-checked:bg-current" />
                {option.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {!isPublished && namedCount > 0 && (
        <p className="font-ui text-[14px] text-tone-cardinal">
          {namedCount} of these already have a name. Apply replaces them.
        </p>
      )}
      <p className="font-ui text-[14px] text-fg-2">{isPublished ? PUBLISHED_HELP : `${DRAFT_HELP} The first assigned person stays responsible when you change a displayed name.`}</p>
      <div className="flex flex-wrap gap-2">
        <CapsuleButton
          variant="primary"
          disabled={!canApply}
          type="submit"
        >
          {busy ? 'Assigning…' : `Apply to ${count}`}
        </CapsuleButton>
        <CapsuleButton type="button" variant="quiet" onClick={onClear}>Clear selection</CapsuleButton>
      </div>
      </form>
    </Glass>
  );
}
