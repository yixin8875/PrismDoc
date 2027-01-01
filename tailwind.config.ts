import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Segoe UI',
          'Microsoft YaHei UI',
          'Microsoft YaHei',
          'PingFang SC',
          '-apple-system',
          'BlinkMacSystemFont',
          'sans-serif',
        ],
        mono: [
          'Cascadia Mono',
          'Cascadia Code',
          'Consolas',
          'JetBrains Mono',
          'Fira Code',
          'ui-monospace',
          'SFMono-Regular',
          'monospace',
        ],
      },
      colors: {
        brand: {
          50: '#eef0ff',
          100: '#e0e4ff',
          400: '#7c85f5',
          500: '#5e6ad2',
          600: '#4b55b8',
        },
        surface: {
          dark: '#0f1115',
          panel: '#15181e',
          elevated: '#1c2028',
          border: '#262b36',
        },
      },
    },
  },
  plugins: [],
};

export default config;
