export default {
  content: ['./src/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#f7f2f7',
          100: '#f2e7ef',
          300: '#d9bfd0',
          500: '#714b67',
          700: '#4d3346'
        }
      },
      boxShadow: {
        soft: '0 12px 32px rgba(0,0,0,0.14)'
      }
    }
  },
  plugins: []
};
