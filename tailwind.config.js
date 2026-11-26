/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Charcoal ramp: 50 is the page, 100 cards, 900 text. Kept under the
        // same names so every existing screen turns dark without being rewritten.
        cafe: {
          50: '#08080a',
          100: '#131316',
          200: '#2e2e36',
          300: '#4a4a55',
          400: '#bcbac4',
          500: '#d6d0c4',
          600: '#e6ddcc',
          700: '#f0e7d6',
          800: '#f8f2e6',
          900: '#ffffff'
        },
        // Rich amber-yellow: a solid, warm gold that stays legible under
        // near-black text. Never a pale wash or a striped highlight.
        gold: {
          100: '#fff7db',
          200: '#ffecae',
          300: '#ffdd73',
          400: '#eab308',
          500: '#cf9c05',
          600: '#a87c04',
          700: '#7d5b03'
        }
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif']
      }
    }
  },
  plugins: []
}
