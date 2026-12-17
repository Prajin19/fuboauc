'use client';

import React, { useMemo, useState } from 'react';
import { Check } from '@/components/icons';
import { CLUBS } from '@/lib/theme/clubs';
import { isHex } from '@/lib/theme/color';
import { DEFAULT_DARK, DEFAULT_LIGHT, ThemeMode, ThemeTokens, buildKitTheme } from '@/lib/theme/tokens';
import { ThemePreference, describePreference } from '@/lib/theme/preference';
import { useTheme } from './ThemeProvider';

/** A miniature page in a theme's colours: top bar, band, an accent button and text lines. */
function ThemePreview({ tokens, className = '' }: { tokens: ThemeTokens; className?: string }) {
  return (
    <div className={`overflow-hidden border ${className}`} style={{ background: tokens.canvas, borderColor: tokens.hairline }} aria-hidden>
      <div className="h-2.5" style={{ background: tokens.nav }} />
      <div className="h-7 px-2 flex items-center gap-1.5" style={{ background: tokens.band }}>
        <span className="h-1.5 w-9 rounded-full" style={{ background: tokens['on-band'] }} />
        <span className="h-1.5 w-4 rounded-full" style={{ background: tokens['band-accent'] }} />
      </div>
      <div className="px-2 py-2 flex items-center gap-1.5">
        <span className="h-3.5 w-9 rounded-full" style={{ background: tokens['secondary-strong'] }} />
        <span className="flex-1 space-y-1">
          <span className="block h-1 w-full rounded-full" style={{ background: tokens.ink }} />
          <span className="block h-1 w-2/3 rounded-full" style={{ background: tokens.muted }} />
        </span>
      </div>
    </div>
  );
}

function Dots({ colours }: { colours: string[] }) {
  return (
    <span className="flex -space-x-1" aria-hidden>
      {colours.map((c, i) => (
        <span key={i} className="w-3.5 h-3.5 rounded-full border border-hairline" style={{ background: c }} />
      ))}
    </span>
  );
}

/** One choosable theme: preview, name and a tick when it is the current one. */
function Option({
  tokens,
  title,
  detail,
  selected,
  onSelect,
  dots,
}: {
  tokens: ThemeTokens;
  title: string;
  detail?: string;
  selected: boolean;
  onSelect: () => void;
  dots?: string[];
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`group text-left p-2 border-2 transition-colors press ${
        selected ? 'border-arena-green bg-mint' : 'border-hairline-soft hover:border-ink'
      }`}
    >
      <ThemePreview tokens={tokens} className="h-[60px]" />
      <span className="mt-2 flex items-center justify-between gap-2">
        <span className="min-w-0">
          <span className="block font-cond font-bold text-sm uppercase tracking-[0.1em] text-ink truncate">{title}</span>
          {detail && <span className="block text-[11px] text-arena-muted truncate">{detail}</span>}
        </span>
        {selected ? (
          <span className="w-5 h-5 shrink-0 rounded-full bg-arena-green text-white flex items-center justify-center">
            <Check className="w-3 h-3" />
          </span>
        ) : (
          dots && <Dots colours={dots} />
        )}
      </span>
    </button>
  );
}

function Group({ index, title, note, children }: { index: string; title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="pt-6">
      <div className="flex items-baseline gap-3 mb-1">
        <span className="font-display text-2xl leading-none text-arena-green">{index}</span>
        <h3 className="font-display text-2xl leading-none tracking-wide text-ink">{title}</h3>
      </div>
      <p className="text-xs text-arena-muted mb-3">{note}</p>
      {children}
    </section>
  );
}

function ColourField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const valid = isHex(value);
  const id = `theme-${label.toLowerCase()}`;
  return (
    <div>
      <label htmlFor={id} className="kicker block mb-1.5">
        {label}
      </label>
      <div className={`flex items-center gap-2 h-11 pl-1.5 pr-3 rounded-full border bg-arena-surface ${valid ? 'border-hairline-soft' : 'border-arena-rose'}`}>
        <input
          type="color"
          aria-label={`${label} colour picker`}
          value={valid ? value : '#000000'}
          onChange={(e) => onChange(e.target.value)}
          className="w-8 h-8 shrink-0 rounded-full border-0 bg-transparent cursor-pointer p-0"
        />
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value.trim())}
          maxLength={7}
          spellCheck={false}
          className="w-full bg-transparent text-sm font-mono uppercase text-ink focus:outline-none"
          placeholder="#RRGGBB"
        />
      </div>
      {!valid && <p className="mt-1 text-[11px] text-arena-rose">Use a 6-digit HEX colour, e.g. #007D48</p>}
    </div>
  );
}

const SYNC_TEXT: Record<string, string> = {
  saving: 'Saving…',
  saved: 'Saved to your account',
  local: 'Saved on this device (account sync is not set up on this server yet)',
  error: 'Could not save to your account. Try again.',
};

/**
 * Theme picker for the profile page: Default (Light / Dark), a club's Home Kit (light) or Away Kit
 * (dark), or Custom colours in Light or Dark. Choosing applies at once and saves to the account.
 */
export function ThemeSettings() {
  const { preference, setPreference, sync } = useTheme();
  const [customMode, setCustomMode] = useState<ThemeMode>(preference.kind === 'custom' ? preference.mode : 'light');
  const [primary, setPrimary] = useState(preference.kind === 'custom' ? preference.primary : '#007d48');
  const [secondary, setSecondary] = useState(preference.kind === 'custom' ? preference.secondary : '#111111');

  const clubThemes = useMemo(
    () =>
      CLUBS.map((club) => ({
        club,
        home: buildKitTheme('light', club.home.primary, club.home.secondary),
        away: buildKitTheme('dark', club.away.primary, club.away.secondary),
      })),
    []
  );

  const customValid = isHex(primary) && isHex(secondary);
  const customTokens = useMemo(
    () => (customValid ? buildKitTheme(customMode, primary, secondary) : customMode === 'dark' ? DEFAULT_DARK : DEFAULT_LIGHT),
    [customMode, primary, secondary, customValid]
  );
  const customApplied =
    preference.kind === 'custom' &&
    preference.mode === customMode &&
    preference.primary === primary.toLowerCase() &&
    preference.secondary === secondary.toLowerCase();

  const is = (p: ThemePreference) => JSON.stringify(p) === JSON.stringify(preference);
  const choose = (p: ThemePreference) => {
    void setPreference(p);
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2 pb-4 border-b border-arena-cardBorder">
        <div>
          <p className="kicker mb-1">Appearance</p>
          <h2 className="font-display text-4xl leading-[0.9] tracking-wide text-ink">Theme</h2>
        </div>
        <div className="text-right">
          <p className="font-cond font-bold text-sm uppercase tracking-[0.1em] text-ink">{describePreference(preference)}</p>
          <p className="text-[11px] text-arena-muted min-h-[1rem]" role="status" aria-live="polite">
            {SYNC_TEXT[sync] || 'Only you see your theme. It follows your account, not the room.'}
          </p>
        </div>
      </div>

      <Group index="01" title="Default" note="Auction Arena's own black, white and green. Light is the Home kit, Dark the Away kit.">
        <div className="grid grid-cols-2 gap-3">
          <Option
            tokens={DEFAULT_LIGHT}
            title="Light"
            detail="Home"
            selected={is({ kind: 'default', mode: 'light' })}
            onSelect={() => choose({ kind: 'default', mode: 'light' })}
          />
          <Option
            tokens={DEFAULT_DARK}
            title="Dark"
            detail="Away"
            selected={is({ kind: 'default', mode: 'dark' })}
            onSelect={() => choose({ kind: 'default', mode: 'dark' })}
          />
        </div>
      </Group>

      <Group index="02" title="Select Club" note="2026–27 kits. The Home Kit gives a light theme, the Away Kit a dark one.">
        <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-5">
          {clubThemes.map(({ club, home, away }) => (
            <li key={club.id}>
              <p className="font-cond font-bold text-sm uppercase tracking-[0.12em] text-ink mb-1.5">{club.name}</p>
              <div className="grid grid-cols-2 gap-2">
                <Option
                  tokens={home}
                  title="Home Kit"
                  detail={club.home.label}
                  dots={[club.home.primary, club.home.secondary]}
                  selected={is({ kind: 'club', club: club.id, kit: 'home' })}
                  onSelect={() => choose({ kind: 'club', club: club.id, kit: 'home' })}
                />
                <Option
                  tokens={away}
                  title="Away Kit"
                  detail={club.away.label}
                  dots={[club.away.primary, club.away.secondary]}
                  selected={is({ kind: 'club', club: club.id, kit: 'away' })}
                  onSelect={() => choose({ kind: 'club', club: club.id, kit: 'away' })}
                />
              </div>
            </li>
          ))}
        </ul>
      </Group>

      <Group index="03" title="Custom" note="Your own primary and secondary colours, as a light or a dark theme. Text colours adjust to stay readable.">
        <div className="grid sm:grid-cols-[minmax(0,1fr)_200px] gap-4 items-start">
          <div className="space-y-4">
            <div className="inline-flex p-1 rounded-full bg-arena-surface" role="group" aria-label="Custom theme mode">
              {(['light', 'dark'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setCustomMode(m)}
                  aria-pressed={customMode === m}
                  className={`h-9 px-5 rounded-full font-cond font-bold text-sm uppercase tracking-[0.1em] transition-colors ${
                    customMode === m ? 'bg-ink text-white' : 'text-arena-muted hover:text-ink'
                  }`}
                >
                  {m === 'light' ? 'Light' : 'Dark'}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <ColourField label="Primary" value={primary} onChange={setPrimary} />
              <ColourField label="Secondary" value={secondary} onChange={setSecondary} />
            </div>
            <button
              type="button"
              disabled={!customValid || customApplied}
              onClick={() => choose({ kind: 'custom', mode: customMode, primary: primary.toLowerCase(), secondary: secondary.toLowerCase() })}
              className="h-11 px-6 rounded-full bg-arena-green hover:bg-arena-green-hover text-white font-cond font-bold text-sm uppercase tracking-[0.12em] transition-colors disabled:opacity-50 press"
            >
              {customApplied ? 'Custom theme applied' : 'Apply custom theme'}
            </button>
          </div>
          <div>
            <p className="kicker mb-1.5">Preview</p>
            <ThemePreview tokens={customTokens} className="h-[88px]" />
          </div>
        </div>
      </Group>
    </div>
  );
}
