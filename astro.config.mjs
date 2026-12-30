import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';

export default defineConfig({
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
