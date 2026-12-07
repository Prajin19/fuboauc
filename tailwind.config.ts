import type { Config } from "tailwindcss";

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
        background: "#080C14",
        foreground: "#F0F4FC",
        arena: {
          dark: "#05080E",
          card: "#0E1626",
          cardBorder: "#1E293B",
          surface: "#141D30",
          hover: "#1B2742",
          cyan: "#00F0FF",
          green: "#00FF88",
          gold: "#FFB800",
          rose: "#FF3366",
          purple: "#9D4EDD",
          muted: "#94A3B8"
        }
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "sans-serif"],
        display: ["Rajdhani", "Inter", "sans-serif"]
      },
      boxShadow: {
        "cyan-glow": "0 0 20px -3px rgba(0, 240, 255, 0.35)",
        "green-glow": "0 0 20px -3px rgba(0, 255, 136, 0.35)",
        "gold-glow": "0 0 20px -3px rgba(255, 184, 0, 0.35)",
        "card-depth": "0 10px 30px -10px rgba(0, 0, 0, 0.6)"
      }
    },
  },
  plugins: [],
};
export default config;
