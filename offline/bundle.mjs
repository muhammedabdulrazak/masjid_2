import fs from 'node:fs';
const root = 'dist/tv/';
const read = (path) => fs.readFileSync(path, 'utf8');
const write = (path, value) => fs.writeFileSync(root + path, value);
const copy = (from, to) => fs.cpSync(from, to, { recursive: true });
fs.mkdirSync(root + 'js', { recursive: true });
copy('../assets', root + 'assets');
copy('../css', root + 'css');
copy('../shared/schemas', 'dist/schemas');
copy('../admin-web/public/mark.svg', 'dist/mark.svg');
const neutral = (s) =>
  s
    .replaceAll('MASJID AHLUL ISLAM', 'Smart Masjid')
    .replaceAll('MAI-VLY-01', '')
    .replaceAll('VALIYORA, KERALA', '')
    .replaceAll('11.0315', '0')
    .replaceAll('75.9510', '0')
    .replaceAll('Valiyora', '')
    .replaceAll('Ramanattukara', '');
const html = neutral(read('../index.html'))
  .replace(/^.*fonts\.google.*$/gm, '')
  .replace(
    '<link rel="stylesheet" href="css/styles.css"',
    '<link rel="stylesheet" href="fonts.css" /><link rel="stylesheet" href="css/styles.css"',
  )
  .replace(
    '<script defer src="js/location-weather.js"></script>',
    '<script defer src="/bridge.js"></script>',
  )
  .replace(/href="https:\/\/www.openstreetmap.org[^"]*"/g, 'href="#"');
write('index.html', html);
for (const name of [
  'app',
  'audio-storage',
  'prayer-engine',
  'display-state',
  'provider',
]) {
  const body = neutral(read('../js/' + name + '.js'))
    .replace('    populatePresets();', '')
    .replace('    populateKioskSnippets();', '');
  write('js/' + name + '.js', body);
}
let css = '';
for (const [name, slug, range, weight] of [
  ['Amiri', 'amiri', 'arabic', '400'],
  ['Amiri', 'amiri', 'arabic', '700'],
  ['Cairo', 'cairo', 'arabic', 'wght'],
  ['Cairo', 'cairo', 'latin', 'wght'],
  ['Outfit', 'outfit', 'latin', 'wght'],
  ['Noto Sans Malayalam', 'noto-sans-malayalam', 'malayalam', 'wght'],
]) {
  const dir =
    'node_modules/@fontsource' +
    (weight === 'wght' ? '-variable' : '') +
    '/' +
    slug +
    '/';
  const file = [slug, range, weight, 'normal.woff2'].join('-');
  copy(dir + 'files/' + file, root + file);
  copy(dir + 'LICENSE', root + slug + '-LICENSE.txt');
  const unicode =
    range === 'arabic'
      ? 'unicode-range:U+0600-06FF,U+0750-077F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFF;'
      : '';
  css +=
    '@font-face{font-family:"' +
    name +
    '";font-weight:' +
    (weight === 'wght' ? '100 1000' : weight) +
    ';src:url(' +
    file +
    ') format("woff2");font-display:swap;' +
    unicode +
    '}\n';
}
write('fonts.css', css);
fs.writeFileSync(
  'dist/index.html',
  read('dist/index.html').replace(
    '</head>',
    '<link rel="stylesheet" href="/tv/fonts.css"></head>',
  ),
);
fs.appendFileSync(
  root + 'css/managed.css',
  `\n#weather-widget { display: none }
  .managed .prayer-time-cell { font-size: min(5.55cqw, calc(5.1cqw * var(--local-font, 1))) }
  .managed .has-iqamah-countdown .prayer-time-cell { font-size: min(4.6cqw, calc(4.2cqw * var(--local-font, 1))) }
  .managed .wide .prayer-time-cell { font-size: min(5.3cqh, calc(4.9cqh * var(--local-font, 1))) }
  .managed .wide .has-iqamah-countdown .prayer-time-cell { font-size: min(4.7cqh, calc(4.4cqh * var(--local-font, 1))) }`,
);
const wav = Buffer.alloc(44 + 2 * 16000);
wav.write('RIFF');
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(16000, 24);
wav.writeUInt32LE(32000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(32000, 40);
for (let i = 0; i < 5000; i++)
  wav.writeInt16LE(
    Math.round(
      11500 *
        Math.sin((2 * Math.PI * i * 880) / 16000) *
        Math.min(1, i / 200, (5000 - i) / 900),
    ),
    44 + 2 * i,
  );
write('alert.wav', wav);
console.log(
  'Bundled offline fonts, shared schemas, themes, alert and display.',
);
