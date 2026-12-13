/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./frontend/index.html",
    "./frontend/src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        background: '#090d16',
        card: '#131b2e',
        accent: '#38bdf8',
        tactile: '#1e293b'
      }
    },
  },
  plugins: [],
}
