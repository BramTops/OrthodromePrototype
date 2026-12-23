import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Thousands of generated data files: watching them delays the first page load by seconds
  server: { watch: { ignored: ['**/data-raw/**', '**/public/data/world/**'] } },
});
