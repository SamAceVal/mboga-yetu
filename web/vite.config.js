import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative paths so the same build works on the website and inside the Android app.
  base: './',
  server: { proxy: { '/api': 'http://localhost:8080' } },
});
