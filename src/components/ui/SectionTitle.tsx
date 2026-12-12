import React from 'react';

interface SectionTitleProps {
  /** A running number ("01") or short code shown in green before the title. */
  index?: string;
  title: React.ReactNode;
  /** Muted text after the title (a count, a hint). */
  meta?: React.ReactNode;
  /** Right-hand action (a link or button). */
  action?: React.ReactNode;
  className?: string;
}

/** A section heading set over a heavy ink rule, like a sports page: number, title, meta, action. */
export function SectionTitle({ index, title, meta, action, className = '' }: SectionTitleProps) {
  return (
    <div className={`flex items-end justify-between gap-4 border-b-2 border-ink pb-2 mb-4 ${className}`}>
      <h2 className="flex items-baseline gap-3 min-w-0">
        {index && <span className="font-cond text-sm font-bold text-arena-green">{index}</span>}
        <span className="font-display text-[28px] sm:text-3xl leading-none tracking-wide truncate">{title}</span>
        {meta && <span className="kicker whitespace-nowrap">{meta}</span>}
      </h2>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
