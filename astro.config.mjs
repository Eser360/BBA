import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';

const site = process.env.SITE_URL;
const base = process.env.BASE_PATH || '/';

export default defineConfig({
  ...(site ? { site } : {}),
  base,
  output: 'static',
  integrations: [preact()],
  build: {
    format: 'directory',
  },
  vite: {
    build: {
      target: 'es2020',
    },
  },
});
