// Genera los archivos para pegar en Apps Script: node tools/build-apps-script.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const swap = (s, a, b) => { if (s.split(a).length !== 2) throw new Error('No encontré una sola vez: ' + a); return s.split(a).join(b); };

function build() {
  let html = read('index.html');
  html = swap(html, '  <link rel="stylesheet" href="styles.css">', `<style>\n${read('styles.css')}</style>`);
  html = swap(html, '  <script src="https://accounts.google.com/gsi/client" async></script>\n', '');
  for (const f of ['js/core.js', 'js/icons.js', 'js/app.js']) html = swap(html, `  <script src="${f}"></script>`, `<script>\n${read(f)}</script>`);
  const note = 'Generado con tools/build-apps-script.js: no editar a mano.';
  return { 'Codigo.gs': `// ${note}\n${read('js/core.js')}\n${read('apps-script/servidor.js')}`, 'Index.html': html.replace('<html', `<!-- ${note} -->\n<html`) };
}

module.exports = build;
if (require.main === module) for (const [f, text] of Object.entries(build())) fs.writeFileSync(path.join(root, 'apps-script', f), text);
