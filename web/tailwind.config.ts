import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: "#FFFFFF",
        surface: "#FFFFFF",
        tint: "#F7F8FA",
        ink: "#0A0B0D",
        muted: "#6B7280",
        line: "#EAECEF",
        accent: {
          DEFAULT: "#059669",
          light: "#ECFDF5",
          dark: "#047857",
        },
        warm: {
          DEFAULT: "#D97706",
          light: "#FEF3C7",
        },
        royal: "#0052FF",
      },
      fontFamily: {
        serif: ["var(--font-serif)", "Iowan Old Style", "Georgia", "serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      boxShadow: {
        card: "0 1px 2px rgba(10, 11, 13, 0.03)",
      },
    },
  },
  plugins: [],
};

export default config;
