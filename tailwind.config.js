/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Eduport orange (from the logo) + charcoal
        brand: {
          50: '#fff5ee',
          100: '#ffe8d6',
          200: '#ffcdab',
          300: '#ffab75',
          400: '#fb7d3c',
          500: '#f26b21',
          600: '#e2520d',
          700: '#bb3d0d',
          800: '#953213',
          900: '#782c13',
        },
        ink: {
          DEFAULT: '#1f2229',
          900: '#15171c',
        },
      },
    },
  },
  plugins: [],
};
