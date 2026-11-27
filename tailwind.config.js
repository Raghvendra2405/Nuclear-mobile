/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        background: '#0b0b0f',
        surface: '#16161d',
        surfaceElevated: '#1f1f29',
        border: '#2a2a36',
        foreground: '#f4f4f6',
        muted: '#9a9aa8',
        primary: '#7c5cff',
        accent: '#ff5c8a',
      },
    },
  },
  plugins: [],
};
