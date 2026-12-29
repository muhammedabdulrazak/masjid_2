// Assembles the Vercel static output directory `public/`:
//   public/admin/  <- admin-web/dist (built with Vite base '/admin/')
//   public/tv/     <- root TV display (index.html, assets, css, js)
// Run after `npm --prefix admin-web run build`. Cross-platform (Node fs).
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public');

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'admin'), { recursive: true });
mkdirSync(join(out, 'tv'), { recursive: true });

const dist = join(root, 'admin-web', 'dist');
if (!existsSync(dist)) {
  console.error('admin-web/dist not found - run the admin-web build first.');
  process.exit(1);
}
cpSync(dist, join(out, 'admin'), { recursive: true });

for (const entry of ['index.html', 'assets', 'css', 'js']) {
  const src = join(root, entry);
  if (existsSync(src)) cpSync(src, join(out, 'tv', entry), { recursive: true });
}
console.log('Assembled Vercel output at public/ (admin/ + tv/)');
