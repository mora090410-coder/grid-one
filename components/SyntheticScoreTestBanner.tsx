import React from 'react';

const SyntheticScoreTestBanner: React.FC = () => (
  <aside
    role="alert"
    className="relative z-40 w-full border-y-4 border-ink bg-cardinal px-4 py-3 text-center text-broadcast-white"
  >
    <p className="text-sm font-black uppercase tracking-[0.18em] sm:text-base">
      GAME REPLAY
    </p>
    <p className="mt-1 text-sm font-bold">
      This game has already ended. This board won’t send winner emails.
    </p>
  </aside>
);

export default SyntheticScoreTestBanner;
