import vue from '@vitejs/plugin-vue';
import frappeui from 'frappe-ui/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'base/web',
  // Only the library's import handling is used; the rest is for Frappe back ends.
  plugins: [frappeui({ frappeProxy: false, jinjaBootData: false, buildConfig: false }), vue()],
  css: { postcss: 'base/web' },
  build: { outDir: '../../dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:4400' }, fs: { allow: ['.', '../../modules', '../../node_modules'] } },
});
