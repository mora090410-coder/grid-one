import React, { useId, useState } from 'react';
import { CapsuleButton, Eyebrow } from '../../../design/primitives';
import type { buildSquareMoment } from './squareMoment';
import './squareMoment.css';

export default function ShareSquareMoment({ moment, indices }: { moment: NonNullable<ReturnType<typeof buildSquareMoment>>; indices: number[] }) {
  const patternId = useId();
  const [status, setStatus] = useState('');
  const [showText, setShowText] = useState(false);
  const fallbackText = moment.text + '\n' + moment.url;
  const share = async () => {
    setStatus('');
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'My GridOne squares', text: moment.text, url: moment.url });
        return;
      } catch (error) {
        if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(fallbackText);
      setStatus('Message copied.');
    } catch {
      setShowText(true);
      setStatus('Select the message below to copy it.');
    }
  };
  return (
    <div className="g1-square-moment flex flex-col gap-2 p-4" aria-label="Share your game-day moment">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0">
          <Eyebrow>My game-day squares{moment.period}</Eyebrow>
          <p className="font-mono tabular-nums text-fg break-words">{moment.detail}</p>
        </div>
        <svg viewBox="0 0 100 100" width="56" height="56" className="shrink-0 text-fg-2" aria-hidden="true">
          <defs><pattern id={patternId} width="10" height="10" patternUnits="userSpaceOnUse"><rect x="1" y="1" width="8" height="8" rx="1.5" fill="currentColor" opacity=".25" /></pattern></defs>
          <rect width="100" height="100" fill={`url(#${patternId})`} />
          {indices.map(index => <rect key={index} x={(index % 10) * 10 + 1} y={Math.floor(index / 10) * 10 + 1}
            width="8" height="8" rx="1.5" className="fill-gold" />)}
        </svg>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <CapsuleButton variant="quiet" onClick={() => void share()}>Share my squares</CapsuleButton>
        <a className="font-ui text-sm text-fg-2 underline underline-offset-4" href="/create?from=board_link">Start a free board</a>
      </div>
      <p className="font-ui text-sm text-fg-2 empty:hidden" role="status">{status}</p>
      {showText && <textarea readOnly value={fallbackText} onFocus={event => event.currentTarget.select()} className="w-full bg-transparent text-fg" aria-label="Copy your game-day message" rows={4} />}
    </div>
  );
}
