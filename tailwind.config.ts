import type { Config } from "tailwindcss";
import plugin from 'tailwindcss/plugin';

/**
 * Design tokens, premium minimal (DESIGN.md): ink on a near-white canvas,
 * black primary buttons, neutral zinc greys. Hues are reserved for meaning:
 * accent (blue: the current thing, the game club), info (teal), success /
 * danger / warning (money in, money out, needs attention), orange (the bar),
 * pink (PlayStation), purple (the owner reserve).
 *
 * Every colour resolves through a CSS variable declared in globals.css, where
 * the dark set is swapped in under `prefers-color-scheme: dark`. `<alpha-value>`
 * keeps opacity modifiers like `bg-gray-950/40` working.
 */
function scale(name: string, shades: number[]) {
  return Object.fromEntries(shades.map((shade) => [shade, `rgb(var(--c-${name}-${shade}) / <alpha-value>)`]));
}

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  // Matches globals.css: the OS setting unless <html data-theme> forces a theme.
  darkMode: [
    "variant",
    [
      '@media (prefers-color-scheme: dark) { &:not([data-theme="light"], [data-theme="light"] *) }',
      '&:is([data-theme="dark"], [data-theme="dark"] *)',
    ],
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
      },
      colors: {
        // Card / panel background: white in light mode, a raised near-black in dark mode.
        surface: "rgb(var(--c-surface) / <alpha-value>)",
        // A marker raised out of a muted track: white in light mode, lighter than the track in dark mode.
        raised: "rgb(var(--c-raised) / <alpha-value>)",
        // Text on a filled accent (primary/success/danger buttons): white in light mode,
        // dark ink in dark mode where the accent fills are light.
        "on-accent": "rgb(var(--c-on-accent) / <alpha-value>)",
        // Neutral zinc greys replace Tailwind's palette everywhere; 950 is the ink.
        gray: scale("gray", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        // Ink, for primary buttons. The hue for the current thing is `accent`.
        primary: scale("primary", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900]),
        accent: scale("accent", [50, 100, 500, 600, 700]),
        info: scale("info", [50, 100, 500, 600, 700]),
        pink: scale("pink", [50, 100, 500, 600, 700]),
        success: scale("success", [50, 100, 500, 600, 700]),
        danger: scale("danger", [50, 100, 400, 500, 600, 700]),
        warning: scale("warning", [50, 100, 500, 600, 700]),
        orange: scale("orange", [50, 100, 500, 600, 700]),
        purple: scale("purple", [50, 100, 500, 600, 700]),
        sidebar: "rgb(var(--c-surface) / <alpha-value>)",
        // The always-dark brand panel on the auth pages and the text on it.
        panel: "rgb(var(--c-panel) / <alpha-value>)",
        "on-panel": "rgb(var(--c-on-panel) / <alpha-value>)",
      },
      ringOffsetColor: {
        DEFAULT: "rgb(var(--c-gray-50))",
      },
      // Controls 10px, cards 12px, dialogs 20px (--radius-control, --radius-card).
      borderRadius: {
        xl: "var(--radius-control)",
        "2xl": "var(--radius-card)",
        "3xl": "1.25rem",
      },
      // Theme-aware through CSS variables (globals.css): soft and wide in light, deeper and tighter in dark.
      boxShadow: {
        sm: "var(--shadow-sm)",
        card: "var(--shadow-card)",
        float: "var(--shadow-float)",
        pop: "var(--shadow-pop)",
      },
      transitionDuration: {
        fast: "var(--motion-fast)",
        base: "var(--motion-base)",
        slow: "var(--motion-slow)",
        exit: "var(--motion-exit)",
      },
      transitionTimingFunction: {
        out: "var(--ease-out)",
        in: "var(--ease-in)",
        spring: "var(--ease-spring)",
      },
    },
  },
  plugins: [
    // `short:` is little height: a phone with the keyboard up, or a phone on its side.
    // A variant, not a screen: a raw entry in `screens` switches off the `max-*` variants.
    plugin(({ addVariant }) => addVariant('short', '@media (max-height: 480px)')),
  ],
};

export default config;
