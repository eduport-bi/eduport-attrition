/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef4ff',
          100: '#d9e5ff',
          200: '#bcd0ff',
          300: '#8eb1ff',
          400: '#5a86ff',
          500: '#345cf7',
          600: '#1f3ceb',
          700: '#1a2fd6',
          800: '#1b29ad',
          900: '#1c2888',
        },
      },
    },
  },
  plugins: [],
};
