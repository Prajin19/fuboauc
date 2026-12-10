import type { Config } from "tailwindcss";

// Light design system (DESIGN.md): black ink, white canvas, one soft gray, a few semantic accents,
// flat square containers and pill-shaped controls. Every page uses the `arena` roles below, so the
// role names stay and only their values follow the system.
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
        arena: {
          dark: "#f5f5f5", // wells and inputs, and the text on solid accent fills
          card: "#ffffff",
          cardBorder: "#e5e5e5",
          surface: "#f5f5f5",
          hover: "#e5e5e5",
          cyan: "#111111", // primary: ink
          green: "#007d48", // success
          gold: "#1151ff", // highlights (prices, winners, pending): info blue
          rose: "#d30005", // danger, urgency: sale red
          purple: "#ed1aa0", // category accent
          muted: "#707072"
        }
      },
      fontFamily: {
        sans: ["var(--font-inter)", "Helvetica", "Arial", "sans-serif"],
        display: ["var(--font-bebas)", "var(--font-inter)", "Arial Narrow", "sans-serif"]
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
