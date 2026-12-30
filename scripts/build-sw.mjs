import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = process.cwd();
const publicDir = resolve(root, 'public');
const distDir = resolve(root, 'dist');

const rawBase = process.env.BASE_PATH || '/';
const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
const withBase = (path) => {
  const clean = path.startsWith('/') ? path.slice(1) : path;
  return `${normalizedBase}${clean}`;
};

if (!existsSync(publicDir)) mkdirSync(publicDir, { recursive: true });

// Manifest kopyası (base path uyarlamalı)
const manifest = JSON.parse(readFileSync(resolve(root, 'src/manifest.webmanifest'), 'utf-8'));
manifest.start_url = withBase(manifest.start_url || '/');
manifest.scope = withBase(manifest.scope || '/');
if (Array.isArray(manifest.icons)) {
  manifest.icons = manifest.icons.map((icon) => ({
    ...icon,
    src: icon.src ? withBase(icon.src) : icon.src,
  }));
}
writeFileSync(
  resolve(publicDir, 'manifest.webmanifest'),
  JSON.stringify(manifest, null, 2) + '\n',
  'utf-8'
);

// Service Worker derlemesi (public/sw.js -> Astro build otomatik dist/sw.js olarak taşır)
await build({
  entryPoints: [resolve(root, 'src/sw.ts')],
  bundle: true,
  format: 'iife',
  target: ['es2020'],
  minify: true,
  define: {
    __BASE_PATH__: JSON.stringify(normalizedBase),
  },
  outfile: resolve(publicDir, 'sw.js'),
});

if (existsSync(distDir)) {
  copyFileSync(
    resolve(publicDir, 'sw.js'),
    resolve(distDir, 'sw.js')
  );
  copyFileSync(
    resolve(publicDir, 'manifest.webmanifest'),
    resolve(distDir, 'manifest.webmanifest')
  );
}

console.log('[build-sw] public/sw.js ve manifest.webmanifest güncellendi.');
