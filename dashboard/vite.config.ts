import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// Relative base: the Fastify service serves the build from any path. In dev the API runs on :3000.
export default defineConfig({
  base: './',
  plugins: [vue()],
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
