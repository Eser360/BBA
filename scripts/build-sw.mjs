import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = process.cwd();
const publicDir = resolve(root, 'public');
const distDir = resolve(root, 'dist');

if (!existsSync(publicDir)) mkdirSync(publicDir, { recursive: true });

// Manifest kopyası
copyFileSync(
  resolve(root, 'src/manifest.webmanifest'),
  resolve(publicDir, 'manifest.webmanifest')
);

// Service Worker derlemesi (public/sw.js -> Astro build otomatik dist/sw.js olarak taşır)
await build({
  entryPoints: [resolve(root, 'src/sw.ts')],
  bundle: true,
  format: 'iife',
  target: ['es2020'],
  minify: true,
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
