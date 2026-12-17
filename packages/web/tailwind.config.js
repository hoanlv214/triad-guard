/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Sora", "system-ui", "-apple-system", "BlinkMacSystemFont", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      colors: {
        canvas: "#0C1418",
        rail: "#0E171C",
        panel: "#121D22",
        well: "#17242A",
        elevated: "#1C2A31",
        line: "#22323A",
        mute: "#8EA2AA",
        jupLime: "#ACF47D",
        jupCyan: "#00BEF0",
        strike: "#F59E0B",
        danger: "#FF4D6A",
      },
    },
  },
  plugins: [],
};
