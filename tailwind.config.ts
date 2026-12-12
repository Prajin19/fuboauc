import type { Config } from "tailwindcss";

// Matchday design system: black ink, white canvas and pitch green, nothing else (red only for
// danger and urgency). Flat square containers, pill-shaped controls, condensed labels, pitch
// textures on dark bands. Every page uses the `arena` roles below, so the role names stay and only
// their values follow the system.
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
      colors: {
        background: "#ffffff",
        foreground: "#111111",
        ink: "#111111",
        canvas: "#ffffff",
        cloud: "#f5f5f5",
        charcoal: "#39393b",
        hairline: { DEFAULT: "#cacacb", soft: "#e5e5e5" },
        // Deep pitch greens for dark bands and the pitch, and a pale green for tinted wells.
        pitch: { DEFAULT: "#0d2818", 2: "#12341f", 3: "#1a4a2c" },
        mint: "#e9f4ee",
        arena: {
          dark: "#f5f5f5", // wells and inputs, and the text on solid accent fills
          card: "#ffffff",
          cardBorder: "#e5e5e5",
          surface: "#f5f5f5",
          hover: "#e5e5e5",
          cyan: "#111111", // primary: ink
          green: "#007d48", // success
          gold: "#2b2b2e", // emphasis (prices, pending, notices): near-black, so green stays the one accent
          rose: "#d30005", // danger, urgency: sale red
          purple: "#0d2818", // category accent (legends): deep pitch green
          muted: "#707072"
        }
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
