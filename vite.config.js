import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('firebase')) return 'vendor-firebase';
            if (id.includes('chart.js')) return 'vendor-chartjs';
            if (id.includes('sweetalert2')) return 'vendor-swal';
            if (id.includes('svelte')) return 'vendor-svelte';
          }
          return undefined;
        }
      }
    }
  }
});
