import React from 'react';

/**
 * The pitch-green half beside the sign-in, sign-up and join forms on wide screens: a caption, a
 * big statement and three short facts. Hidden on phones, where the form stands alone.
 */
export function AuthSide({ kicker, title, facts }: { kicker: string; title: React.ReactNode; facts: string[] }) {
  return (
    <aside className="hidden lg:flex band band-pitch pitch-marks flex-col justify-between gap-12 px-12 py-14">
      <p className="kicker flex items-center gap-2">
        <span className="inline-block w-6 h-[3px] bg-arena-green" />
        {kicker}
      </p>
      <h2 className="font-display text-[84px] xl:text-[96px] leading-[0.84] tracking-wide animate-rise">{title}</h2>
      <ol className="ledger border-t border-white/15 max-w-md">
        {facts.map((fact, i) => (
          <li key={fact} className="flex items-baseline gap-4 py-3">
            <span className="font-display text-2xl leading-none text-[#4ade80]">{String(i + 1).padStart(2, '0')}</span>
            <span className="text-sm text-white/65">{fact}</span>
          </li>
        ))}
      </ol>
    </aside>
  );
}
