import React from 'react';
import Link from 'next/link';
import { ArrowLeft } from '@/components/icons';

interface MastheadProps {
  /** Small caption above the title (with the green rule). */
  kicker?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** A link back up (shown above the kicker). */
  back?: { href: string; label: string };
  /** Right-hand side on wide screens, below the title on phones: stats, actions. */
  aside?: React.ReactNode;
  /** Ink (default) or pitch green. */
  tone?: 'ink' | 'pitch';
  children?: React.ReactNode;
  className?: string;
}

/**
 * The dark band that opens a page: ink or pitch green, faint mowing stripes and pitch markings,
 * a condensed kicker, the display title and an optional aside (stats or actions).
 */
export function Masthead({ kicker, title, subtitle, back, aside, tone = 'ink', children, className = '' }: MastheadProps) {
  return (
    <section className={`band pitch-marks ${tone === 'pitch' ? 'band-pitch' : ''} ${className}`}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 sm:py-9">
        {back && (
          <Link
            href={back.href}
            className="kicker inline-flex items-center gap-1.5 mb-4 hover:!text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {back.label}
          </Link>
        )}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="min-w-0 animate-rise">
            {kicker && (
              <p className="kicker flex items-center gap-2 mb-2">
                <span className="inline-block w-6 h-[3px] bg-arena-green" />
                {kicker}
              </p>
            )}
            <h1 className="font-display text-[44px] sm:text-6xl leading-[0.88] tracking-wide break-words">{title}</h1>
            {subtitle && <p className="mt-3 text-sm text-white/60 max-w-2xl leading-relaxed">{subtitle}</p>}
            {children}
          </div>
          {aside && <div className="shrink-0 lg:max-w-[50%]">{aside}</div>}
        </div>
      </div>
    </section>
  );
}
