import React from 'react';

/**
 * The app's own icon set, drawn for Auction Arena on a 24 x 24 grid.
 *
 * One stroke weight (1.75), square line ends and sharp corners, to match the square cards and
 * pill buttons of the design system. Icons are used only where they carry meaning (actions,
 * status, navigation back/close, loading), never as decoration next to headings or labels.
 * Size and colour come from the className (e.g. "w-4 h-4 text-arena-muted"); icons inherit
 * currentColor. They are hidden from screen readers: the text next to them says what they mean,
 * and icon-only buttons carry their own aria-label.
 */
type IconProps = { className?: string };

function Svg({ className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {children}
    </svg>
  );
}

/** The logo mark: an A whose crossbar is a ball. */
export function Mark({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true" focusable="false" className={className}>
      <path d="M4.5 21 12 3l7.5 18" stroke="currentColor" strokeWidth={2.5} strokeLinecap="square" strokeLinejoin="miter" />
      <circle cx="12" cy="15" r="2.6" fill="currentColor" />
    </svg>
  );
}

// --- Navigation -------------------------------------------------------------------------------

export function ArrowLeft({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M19.5 12H5" />
      <path d="M10.5 6.5 5 12l5.5 5.5" />
    </Svg>
  );
}

export function ArrowRight({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4.5 12H19" />
      <path d="M13.5 6.5 19 12l-5.5 5.5" />
    </Svg>
  );
}

export function ChevronRight({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m9.5 6 6 6-6 6" />
    </Svg>
  );
}

export function ChevronDown({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m6 9.5 6 6 6-6" />
    </Svg>
  );
}

export function Close({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />
    </Svg>
  );
}

// --- Status -----------------------------------------------------------------------------------

export function Check({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m4.5 12.5 4.75 4.75L19.5 7" />
    </Svg>
  );
}

/** Two ticks: a message was read. */
export function CheckDouble({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m2 12.5 4.5 4.5L15 8.5" />
      <path d="m12.5 16.5.5.5 9-9" />
    </Svg>
  );
}

/** Errors and warnings: a diamond with an exclamation mark. */
export function Alert({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 2.75 21.25 12 12 21.25 2.75 12Z" />
      <path d="M12 8v4.75" />
      <path d="M12 15.75v.5" strokeWidth={2.25} />
    </Svg>
  );
}

/** Neutral information: a square with an i. */
export function Info({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 4h16v16H4z" />
      <path d="M12 11v5.5" />
      <path d="M12 7.75v.5" strokeWidth={2.25} />
    </Svg>
  );
}

/** Loading: three quarters of a ring. Pass "animate-spin" in the className. */
export function Spinner({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5" />
    </Svg>
  );
}

/** Time left on a countdown. */
export function Clock({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.25V12l3.25 2.25" />
    </Svg>
  );
}

export function Lock({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 10.5h14v10H5z" />
      <path d="M8.25 10.5V7.75a3.75 3.75 0 0 1 7.5 0v2.75" />
      <path d="M12 14.5v2" />
    </Svg>
  );
}

// --- Actions ----------------------------------------------------------------------------------

export function Plus({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

export function Search({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 5 5" />
    </Svg>
  );
}

export function Send({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3.5 4.5 20.5 12 3.5 19.5 6.25 12Z" />
      <path d="M6.25 12h6.25" />
    </Svg>
  );
}

export function Copy({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M8.5 8.5h11v11h-11z" />
      <path d="M15.5 8.5v-4h-11v11h4" />
    </Svg>
  );
}

export function Trash({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 6.5h16" />
      <path d="M9.5 6.5v-2.5h5v2.5" />
      <path d="M6.5 6.5 7.5 20h9l1-13.5" />
      <path d="M10.25 10.5v5.5M13.75 10.5v5.5" />
    </Svg>
  );
}

/** Try again / reset. */
export function Retry({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 3.5V8H15" />
    </Svg>
  );
}

export function Upload({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 15V4.5" />
      <path d="M7.5 9 12 4.5 16.5 9" />
      <path d="M4.5 14.5v5h15v-5" />
    </Svg>
  );
}

export function LogOut({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M10 4H4.5v16H10" />
      <path d="M9.5 12h10" />
      <path d="m15.5 8 4 4-4 4" />
    </Svg>
  );
}

/** Settings: two sliders. */
export function Settings({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 7.5h8.5M17 7.5h3M4 16.5h3M11.5 16.5H20" />
      <path d="M12.5 5.5h4.5v4h-4.5zM7 14.5h4.5v4H7z" />
    </Svg>
  );
}

export function Filter({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 5h16l-6.25 7.5v6L10.25 20v-7.5Z" />
    </Svg>
  );
}

/** Drag handle: six dots. */
export function Grip({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M9 6v.5M15 6v.5M9 11.75v.5M15 11.75v.5M9 17.5v.5M15 17.5v.5" strokeWidth={2.5} />
    </Svg>
  );
}

/** A trade: two arrows passing each other. */
export function Swap({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 8.5h15" />
      <path d="m15.5 5 3.5 3.5-3.5 3.5" />
      <path d="M20 15.5H5" />
      <path d="M8.5 12 5 15.5 8.5 19" />
    </Svg>
  );
}

// --- Auction controls ---------------------------------------------------------------------------

export function Gavel({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M9.25 2.75 15.5 9l-3.25 3.25L6 6Z" />
      <path d="m13.9 10.6 6.6 6.6" />
      <path d="M3.5 20.5h9" />
    </Svg>
  );
}

export function Play({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M7 4.5v15L19 12Z" />
    </Svg>
  );
}

export function Pause({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M7 5h3v14H7zM14 5h3v14h-3z" />
    </Svg>
  );
}

export function Skip({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 5v14l10-7Z" />
      <path d="M18.5 5v14" />
    </Svg>
  );
}

/** Full screen: four corners pointing out. */
export function Expand({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
    </Svg>
  );
}

/** Leave full screen: four corners pointing in. */
export function Collapse({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />
    </Svg>
  );
}

export function SoundOn({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3.5 9h4l5-4v14l-5-4h-4z" />
      <path d="M16 9.25a3.75 3.75 0 0 1 0 5.5" />
      <path d="M18.5 6.5a7.5 7.5 0 0 1 0 11" />
    </Svg>
  );
}

export function SoundOff({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3.5 9h4l5-4v14l-5-4h-4z" />
      <path d="m16.5 9.5 5 5M21.5 9.5l-5 5" />
    </Svg>
  );
}

// --- People, messages -----------------------------------------------------------------------------

export function Chat({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 5h16v11h-9.5L6 19.5V16H4z" />
    </Svg>
  );
}

export function Bell({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" />
      <path d="M10 21.25h4" />
    </Svg>
  );
}

/** A team: two shirts, one behind the other. */
export function Team({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M10 6.5 8 5.5 4 7.5l1.5 3 1.5-.75V18h7" />
      <path d="m13.5 7.5 2.5-1.5 2.5 1.5 3 1.75-1.5 3-1.5-.75V20h-9v-8.25l-1.5.75-1.5-3Z" />
    </Svg>
  );
}

// --- Football -------------------------------------------------------------------------------------

/** A ball: a black centre panel, five seams and the black panels at the rim. Goals. */
export function Ball({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8.60L15.23 10.95L14 14.75L10 14.75L8.77 10.95Z" fill="currentColor" strokeWidth={1} />
      <path d="M12 8.60L12 5.80M15.23 10.95L17.90 10.08M14 14.75L15.64 17.02M10 14.75L8.36 17.02M8.77 10.95L6.10 10.08" strokeWidth={1.25} />
      <path d="M12 5.80L15.05 5.15L14.38 3.11L9.62 3.11L8.95 5.15ZM17.90 10.08L19.46 12.78L21.19 11.52L19.72 6.99L17.57 6.98ZM15.64 17.02L13.56 19.34L15.30 20.59L19.15 17.79L18.50 15.75ZM8.36 17.02L5.50 15.75L4.85 17.79L8.70 20.59L10.44 19.34ZM6.10 10.08L6.43 6.98L4.28 6.99L2.81 11.52L4.54 12.78Z" fill="currentColor" strokeWidth={1} />
    </Svg>
  );
}

/** A boot with studs. Assists. */
export function Boot({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3.5 16V7.5h5l2 3.5 7.75 1.4c1.6.3 2.75 1.5 2.75 3V16Z" />
      <path d="M6.5 16v2.5M11.5 16v2.5M17 16v2.5" />
    </Svg>
  );
}

/** A goalkeeper glove. Clean sheets. */
export function Glove({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M7.5 21v-4.5l-3-3.5 1.75-1.75L8 13V5.75a1.5 1.5 0 0 1 3 0V11V4.5a1.5 1.5 0 0 1 3 0V11V6a1.5 1.5 0 0 1 3 0v8.5c0 2.75-1 4.5-1.5 6.5Z" />
      <path d="M7.5 18h8.5" />
    </Svg>
  );
}

/** A star. Player of the match. */
export function Star({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m12 3 2.6 6.2 6.7.5-5.1 4.3 1.6 6.6L12 17.1l-5.8 3.5 1.6-6.6-5.1-4.3 6.7-.5Z" />
    </Svg>
  );
}

export function Trophy({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M7 3.5h10V9a5 5 0 0 1-10 0z" />
      <path d="M7 5.5H3.75V7a3.25 3.25 0 0 0 3.25 3.25M17 5.5h3.25V7A3.25 3.25 0 0 1 17 10.25" />
      <path d="M12 14v4.5M8 20.5h8" />
    </Svg>
  );
}

/** A booking: a referee's card, filled with its colour (pass bg-free text colour, e.g. text-[#f5c400]). */
export function Card({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false" className={className}>
      <rect x="6.5" y="3.5" width="11" height="17" fill="currentColor" />
    </svg>
  );
}
