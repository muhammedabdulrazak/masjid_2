import fs from 'node:fs';
export default {
  build: { target: 'chrome95' },
  plugins: [
    {
      name: 'shared-admin-styles',
      enforce: 'pre',
      load(id) {
        if (id.replaceAll('\\', '/').endsWith('admin-web/src/styles.css'))
          return fs
            .readFileSync(id, 'utf8')
            .replace("@import 'tailwindcss';", '');
      },
    },
  ],
};
