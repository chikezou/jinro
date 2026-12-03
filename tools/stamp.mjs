// 公開前に実行する：node tools/stamp.mjs
// js/ の各ファイルの中身から版番号を作り、index.html のインポートマップに書き込む。
// 中身が変わったファイルだけ、ブラウザが新しく読み込むようになる（キャッシュ対策）。
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
export function stamps() {
  const files = readdirSync(new URL('js/', root)).filter(f => f.endsWith('.js')).sort();
  const map = {};
  const all = createHash('sha256');
  for (const f of files) {
    const buf = readFileSync(new URL('js/' + f, root));
    const h = createHash('sha256').update(buf).digest('hex').slice(0, 8);
    map['./js/' + f] = './js/' + f + '?v=' + h;
    all.update(h);
  }
  const css = createHash('sha256').update(readFileSync(new URL('css/style.css', root))).digest('hex').slice(0, 8);
  all.update(css);
  return { map, css, version: all.digest('hex').slice(0, 7) };
}

export function render(html, { map, css, version }) {
  const block = `<script type="importmap">\n${JSON.stringify({ imports: map }, null, 2)}\n</script>`;
  html = html.replace(/<script type="importmap">[\s\S]*?<\/script>\n?/, '');
  html = html.replace('<link rel="stylesheet"', block + '\n<link rel="stylesheet"');
  html = html.replace(/href="css\/style\.css(\?v=[^"]*)?"/, `href="css/style.css?v=${css}"`);
  html = html.replace(/src="(\.\/)?js\/ui\.js(\?v=[^"]*)?"/, `src="${map["./js/ui.js"]}"`);
  html = html.replace(/<html lang="ja"[^>]*>/, `<html lang="ja" data-version="${version}">`);
  return html;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const p = new URL('index.html', root);
  const out = render(readFileSync(p, 'utf8'), stamps());
  writeFileSync(p, out);
  // 紹介サイト（site/）も、共通の site.css に版番号を付ける
  const sc = createHash('sha256').update(readFileSync(new URL('site/site.css', root))).digest('hex').slice(0, 8);
  for (const f of readdirSync(new URL('site/', root)).filter(f => f.endsWith('.html'))) {
    const q = new URL('site/' + f, root);
    const h = readFileSync(q, 'utf8');
    const h2 = h.replace(/href="site\.css(\?v=[^"]*)?"/, `href="site.css?v=${sc}"`);
    if (h2 !== h) writeFileSync(q, h2);
  }
  console.log('stamped', stamps().version, 'site.css', sc);
}
