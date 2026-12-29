import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';

await mkdir('dist/assets', { recursive: true });
await build({
  entryPoints: ['src/main.tsx'], bundle: true, minify: true, sourcemap: true,
  outfile: 'dist/assets/app.js', target: ['es2022'], format: 'esm',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
});
await copyFile('index.html', 'dist/index.html');
await copyFile('public/icon.svg', 'dist/icon.svg');
console.log('Built React app in frontend/dist');
