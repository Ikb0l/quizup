/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Shared Admin palette: evergreen navigation, quiet sage surfaces.
        primary: {
          50: '#eff7ef', 100: '#deeddc', 200: '#c2dfba', 300: '#9fc99a',
          400: '#72ac79', 500: '#42875b', 600: '#246b50', 700: '#1d5843',
          800: '#194738', 900: '#102d28', DEFAULT: '#246b50',
        },
        accent: {
          50: '#f4faed', 100: '#e8f5d9', 200: '#d1edb5', 300: '#bce7a5',
          400: '#9cd173', 500: '#70a951', 600: '#557e3d', 700: '#416331',
          800: '#344e2c', 900: '#293f25', DEFAULT: '#bce7a5',
        },
        slate: {
          50: '#f5f7f3', 100: '#edf2eb', 200: '#e1e8e1', 300: '#c7d3c8',
          400: '#87998e', 500: '#607366', 600: '#4c6456', 700: '#354e40',
          800: '#233d30', 900: '#172b26', 950: '#0d1e18',
        },
        surface: {
          app: '#f8faf7', panel: '#ffffff', soft: '#eff4ed',
          glass: '#ffffff', border: '#e1e8e1',
        },
        sidebar: { bg: '#102d28', hover: '#1d4037', active: '#bce7a5' },
        // Status colors
        success: '#22c55e',
        error: '#ef4444',
        warning: '#f59e0b',
        info: '#3b82f6',
        // Difficulty colors (for questions)
        difficulty: {
          easy: '#22c55e',
          medium: '#f59e0b',
          hard: '#ef4444',
        },
        // Rank colors
        rank: {
          bronze: '#cd7f32',
          silver: '#c0c0c0',
          gold: '#ffd700',
          platinum: '#e5e4e2',
          diamond: '#b9f2ff',
          master: '#9932cc',
          grandmaster: '#ff4500',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '"Segoe UI"', 'Tahoma', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', '"Segoe UI"', 'sans-serif'],
      },
      boxShadow: {
        glass: '0 10px 30px rgba(15, 23, 42, 0.10)',
        soft: '0 4px 18px rgba(15, 23, 42, 0.08)',
        lift: '0 16px 36px rgba(15, 23, 42, 0.16)',
      },
      borderRadius: {
        xl2: '1.125rem',
      },
      transitionTimingFunction: {
        polished: 'cubic-bezier(0.22, 0.61, 0.36, 1)',
      },
    },
  },
  plugins: [],
}
