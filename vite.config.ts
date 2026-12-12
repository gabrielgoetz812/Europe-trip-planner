import { defineConfig } from 'vite';

export default defineConfig({
  build: { target: 'es2022', sourcemap: true },
  server: {
    // `npm run dev` serves the frontend; API calls go to `wrangler pages dev` on port 8788.
    proxy: { '/api': 'http://localhost:8788' },
  },
});
