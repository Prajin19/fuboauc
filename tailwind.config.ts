import type { Config } from "tailwindcss";

// Matchday design system: black ink, white canvas and pitch green, nothing else (red only for
// danger and urgency). Flat square containers, pill-shaped controls, condensed labels, pitch
// textures on dark bands. Every page uses the `arena` roles below, so the role names stay and only
// their values follow the system: the active theme supplies the values.

/** A theme colour: its CSS variable, with Tailwind's opacity modifier. */
const v = (token: string) => `rgb(var(--c-${token}) / <alpha-value>)`;

const config: Config = {
  darkMode: ["class"],
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/modules/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // Every colour is a theme token (src/lib/theme/tokens.ts) held in a CSS variable as "r g b", so
      // one set of variables re-colours the whole app and opacity modifiers (bg-ink/80) still work.
      // Dark surfaces (bands, ink fills, accent fills) re-point white, signal and the -text roles at
      // colours that read on them: see "Surfaces" in globals.css.
      colors: {
        background: v("canvas"),
        foreground: v("ink"),
        ink: v("ink"),
        canvas: v("canvas"),
        cloud: v("surface"),
        charcoal: v("charcoal"),
        hairline: { DEFAULT: v("hairline"), soft: v("hairline-soft") },
        // Deep band greens (or the kit's deep colour) for dark bands and photo backdrops, and the pale accent wash.
        pitch: { DEFAULT: v("pitch"), 2: v("pitch-2"), 3: v("pitch-3") },
        mint: v("tint"),
        // White means "light on a dark surface": plain white on the page, the surface's text colour inside one.
        white: v("white"),
        // The bright accent and alarm colours that read on dark surfaces (was #4ade80 and #ff6b6b).
        signal: { DEFAULT: v("signal"), danger: v("signal-danger") },
        "on-accent": v("on-accent"),
        arena: {
          dark: v("surface"), // wells and inputs
          card: v("card"),
          cardBorder: v("hairline-soft"),
          surface: v("surface"),
          hover: v("surface-2"),
          cyan: v("ink"), // primary: ink
          green: { DEFAULT: v("accent-text"), hover: v("accent-hover") }, // success and calls to action
          gold: v("emph"), // emphasis (prices, pending, notices)
          rose: v("danger-text"), // danger, urgency
          purple: v("pitch"), // category accent (legends)
          muted: v("muted"),
        },
      },
      // Fills differ from text where a role has a solid form: bg-ink is the dark fill (top bar, chips),
      // bg-arena-green the accent fill, bg-arena-rose the danger fill.
      backgroundColor: {
        ink: v("ink-fill"),
        charcoal: v("ink-fill-2"),
        arena: {
          cyan: v("ink-fill"),
          green: { DEFAULT: v("accent"), hover: v("accent-hover") },
          rose: v("danger"),
        },
      },
      // text-arena-dark is only used on solid fills: it is the fill's own text colour. Pitch green as
      // text (the legends category) gets a version that reads on the page.
      textColor: {
        arena: { dark: v("white"), purple: v("pitch-text") },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "Helvetica", "Arial", "sans-serif"],
        display: ["var(--font-bebas)", "var(--font-inter)", "Arial Narrow", "sans-serif"],
        // Labels, tabs, table heads and numbers: the broadcast-caption tier.
        cond: ["var(--font-barlow)", "var(--font-inter)", "Arial Narrow", "sans-serif"]
      },
      keyframes: {
        rise: { from: { opacity: "0", transform: "translateY(6px)" }, to: { opacity: "1", transform: "none" } },
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        tick: { "0%": { transform: "translateY(-30%)", opacity: "0" }, "100%": { transform: "none", opacity: "1" } },
        sweep: { from: { transform: "scaleX(0)" }, to: { transform: "scaleX(1)" } }
      },
      animation: {
        rise: "rise 240ms cubic-bezier(.2,.7,.2,1) both",
        "fade-in": "fade-in 200ms ease-out both",
        tick: "tick 260ms cubic-bezier(.2,.7,.2,1) both",
        sweep: "sweep 500ms cubic-bezier(.2,.7,.2,1) both"
      },
      // Flat system: no elevation and no glows.
      boxShadow: {
        "cyan-glow": "none",
        "green-glow": "none",
        "gold-glow": "none",
        "card-depth": "none",
        sm: "none",
        DEFAULT: "none",
        md: "none",
        lg: "none",
        xl: "none",
        "2xl": "none",
        inner: "none"
      },
      // Containers are square; buttons, chips, badges and text inputs use rounded-full.
      borderRadius: {
        DEFAULT: "0px",
        lg: "0px",
        xl: "0px",
        "2xl": "0px",
        "3xl": "0px"
      }
    },
  },
  plugins: [],
};
export default config;
