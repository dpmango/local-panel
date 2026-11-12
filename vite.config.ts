import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

export default defineConfig({
  root: 'web',
  publicDir: '../public',
  envDir: false,
  plugins: [solid()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    copyPublicDir: false,
    modulePreload: false,
    rolldownOptions: { output: { entryFileNames: 'app.js', codeSplitting: false } },
  },
});
