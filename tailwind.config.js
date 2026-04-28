/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#faf8f6',
          100: '#f0ebe4',
          200: '#e0d5c8',
          300: '#cdb9a5',
          400: '#b89a80',
          500: '#a78264',
          600: '#9a7358',
          700: '#805f4a',
          800: '#694e40',
          900: '#574236',
        },
        leather: {
          400: '#b89a80',
          500: '#a07050',
          600: '#8b5e3c',
          700: '#6e4a30',
        },
      },
    },
  },
  plugins: [],
};
