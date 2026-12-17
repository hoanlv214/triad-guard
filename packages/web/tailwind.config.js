/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      colors: {
        obsidian: {
          950: "#0B0E14",
          900: "#121722",
          850: "#181F2E",
          800: "#1E273A",
        },
        mint: {
          DEFAULT: "#00E599",
          400: "#1FF0A8",
          500: "#00E599",
          600: "#00C482",
        },
        coral: {
          DEFAULT: "#FF4D6A",
          400: "#FF6B84",
          500: "#FF4D6A",
          600: "#E03A56",
        },
      },
    },
  },
  plugins: [],
};
