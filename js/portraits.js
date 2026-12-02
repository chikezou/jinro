// 暫定の似顔絵（SVG）。外見の設定から描く。表情は FACES の7種類。
// 画像を用意したら PORTRAIT_FILES に登録すると、その人・その表情だけ画像に差し替わる。

export const FACES = ['normal', 'smile', 'angry', 'sad', 'surprised', 'thinking', 'worried'];
export const FACE_LABEL = { normal: 'ふつう', smile: '笑顔', angry: '怒り', sad: '悲しみ', surprised: '驚き', thinking: '考え中', worried: '不安' };

// 例：{ kuroda: { normal: 'assets/chars/kuroda/normal.webp', smile: '...' } }
// 登録のない表情は normal の画像、それもなければ似顔絵を使う。
// イラスト（表情は5種類：平常・笑顔・怒り・悲しみ・動揺）。考え中は平常、驚きと不安は動揺の絵を使う
const DRAWN = ['kuroda', 'misaki', 'ren', 'aya', 'todo', 'yuto', 'yui', 'tachibana', 'ishida', 'hayakawa', 'gm'];
const FILE_OF = { normal: 'normal', smile: 'smile', angry: 'angry', sad: 'sad', surprised: 'surprised', thinking: 'normal', worried: 'surprised' };
export const PORTRAIT_FILES = Object.fromEntries(DRAWN.map(id => [id, Object.fromEntries(FACES.map(f => [f, `assets/chars/${id}/${FILE_OF[f]}.webp`]))]));

const SKIN = '#f2d3b8', SKIN_SHADE = '#e3b996';

// 人物ごとの見た目
const LOOK = {
  kuroda: { bg: '#2c3440', skin: SKIN, hair: '#1b1b1f', style: 'slick', glasses: true, wear: 'suit', cloth: '#4a4d55', tie: '#2c3e70', tieStripe: true },
  misaki: { bg: '#4a3a32', skin: '#f6dcc5', hair: '#a0683c', style: 'bob', young: true, wear: 'knit', cloth: '#f1ece2' },
  ren: { bg: '#3e3a2c', skin: SKIN, hair: '#7a4f2e', style: 'longish', wear: 'jacket', cloth: '#c9b48e', inner: '#f3f0ea' },
  aya: { bg: '#2e3c48', skin: '#f3d6bd', hair: '#4a3024', style: 'tied', wear: 'blouse', cloth: '#b9d3ea' },
  todo: { bg: '#3a3230', skin: '#e6bf9c', hair: '#8d8a86', hairDark: '#3a3836', style: 'crop', wide: true, wear: 'jacket', cloth: '#45474b', inner: '#2b2c30', lines: true },
  yuto: { bg: '#25303a', skin: '#f3d8c2', hair: '#121214', style: 'short', slim: true, wear: 'turtle', cloth: '#18181b' },
  yui: { bg: '#34324a', skin: '#f7dfca', hair: '#141416', style: 'shoulder', young: true, wear: 'cardigan', cloth: '#26315a', inner: '#f5f5f2' },
  tachibana: { bg: '#3a2e36', skin: '#f3d5bf', hair: '#3e2a20', style: 'shortbob', wear: 'suit', cloth: '#1d1d21', inner: '#f2f2f0' },
  ishida: { bg: '#3a3528', skin: '#efcfb2', hair: '#e9e6e0', style: 'back', mustache: '#e2ded6', wear: 'tweed', cloth: '#7d6448', tie: '#4c5a3a', lines: true, old: true },
  hayakawa: { bg: '#2a2a2a', skin: '#ecc8a8', hair: '#161616', style: 'messy', stubble: true, wear: 'leather', cloth: '#1c1c1e', inner: '#6d6d70' },
  gm: { bg: '#2a1f22', skin: '#efd0b6', hair: '#f0ede8', style: 'gm', mustache: '#ecebe6', beard: true, wear: 'tails', cloth: '#111114', vest: '#8e1f2a', old: true, lines: true },
};

export function portraitURL(id, face = 'normal') {
  const f = PORTRAIT_FILES[id];
  if (!f) return null;
  return f[face] || f.normal || null;
}

// 似顔絵の SVG 文字列（img に入れたいときは data URL にする）
export function portraitSVG(id, face = 'normal', { label } = {}) {
  const L = LOOK[id];
  if (!L) return silhouette(label || '?');
  if (!FACES.includes(face)) face = 'normal';
  const p = [];
  p.push(`<rect width="100" height="100" fill="${L.bg}"/>`);
  p.push(backHair(L));
  p.push(body(L));
  // 首
  p.push(`<path d="M43 58 L43 70 Q50 74 57 70 L57 58 Z" fill="${L.skin}"/><path d="M43 64 Q50 68 57 64 L57 60 L43 60 Z" fill="${SKIN_SHADE}" opacity=".45"/>`);
  if (L.wear === 'turtle') p.push(`<path d="M40 66 Q50 72 60 66 L61 76 Q50 81 39 76 Z" fill="${L.cloth}"/><path d="M41 70 Q50 75 59 70" stroke="#2a2a2e" stroke-width="1" fill="none"/>`);
  // 耳と顔
  const rx = L.wide ? 19 : L.slim ? 16 : 17.5;
  p.push(`<ellipse cx="${50 - rx}" cy="46" rx="3" ry="4.5" fill="${L.skin}"/><ellipse cx="${50 + rx}" cy="46" rx="3" ry="4.5" fill="${L.skin}"/>`);
  p.push(`<path d="M${50 - rx} 40 Q${50 - rx} 22 50 22 Q${50 + rx} 22 ${50 + rx} 40 L${50 + rx - 1} 50 Q${50 + rx - 4} 62 50 64 Q${50 - rx + 4} 62 ${50 - rx + 1} 50 Z" fill="${L.skin}"/>`);
  if (L.stubble) p.push(`<path d="M${52 - rx} 50 Q${50 - rx + 4} 62 50 64 Q${50 + rx - 4} 62 ${48 + rx} 50 Q50 58 ${52 - rx} 50 Z" fill="#5a4a40" opacity=".25"/>`);
  if (L.lines) p.push(`<path d="M42 52 Q40 56 42 59 M58 52 Q60 56 58 59" stroke="#b98d6c" stroke-width=".8" fill="none" opacity=".7"/>`);
  if (L.old) p.push(`<path d="M41 33 Q50 31 59 33" stroke="#c49a7a" stroke-width=".7" fill="none" opacity=".6"/>`);
  // 頬（若い人と笑顔）
  if (L.young || face === 'smile') p.push(`<ellipse cx="39" cy="53" rx="3.5" ry="2" fill="#f0a3a0" opacity=".35"/><ellipse cx="61" cy="53" rx="3.5" ry="2" fill="#f0a3a0" opacity=".35"/>`);
  p.push(features(L, face));
  if (L.mustache) p.push(`<path d="M42 56 Q46 53 50 55 Q54 53 58 56 Q55 58 50 57 Q45 58 42 56 Z" fill="${L.mustache}"/>`);
  if (L.beard) p.push(`<path d="M45 60 Q50 67 55 60 Q53 63 50 63 Q47 63 45 60 Z" fill="${L.mustache}"/>`);
  p.push(frontHair(L));
  if (L.glasses) p.push(`<g stroke="#111" stroke-width="1.1" fill="none"><rect x="36.5" y="42.5" width="11" height="7" rx="1.5"/><rect x="52.5" y="42.5" width="11" height="7" rx="1.5"/><path d="M47.5 45.5 L52.5 45.5 M36.5 45 L33 44 M63.5 45 L67 44"/></g>`);
  if (face === 'worried') p.push(`<path d="M68 34 Q66 38 68 40 Q70 38 68 34 Z" fill="#9fd0f0" opacity=".9"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="14 11 72 72">${p.join('')}</svg>`;
}

export function portraitDataURL(id, face, opt) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(portraitSVG(id, face, opt));
}

// プレイヤー（参加モード）用：顔のないシルエットに名前の頭文字
function silhouette(label) {
  const ch = String(label || '?').slice(0, 1).replace(/[<>&"']/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#22343a"/>` +
    `<path d="M12 100 Q16 74 36 70 L64 70 Q84 74 88 100 Z" fill="#3d5a63"/><circle cx="50" cy="44" r="19" fill="#3d5a63"/>` +
    `<text x="50" y="51" font-size="20" text-anchor="middle" fill="#cfe6ec" font-family="sans-serif">${ch}</text></svg>`;
}

function backHair(L) {
  const c = L.hair;
  switch (L.style) {
    case 'bob': return `<path d="M29 44 Q28 20 50 18 Q72 20 71 44 L71 60 Q60 64 50 62 Q40 64 29 60 Z" fill="${c}"/>`;
    case 'shoulder': return `<path d="M29 44 Q28 19 50 18 Q72 19 71 44 L73 72 Q60 76 50 72 Q40 76 27 72 Z" fill="${c}"/>`;
    case 'shortbob': return `<path d="M30 44 Q29 20 50 19 Q71 20 70 44 L70 56 Q60 58 50 57 Q40 58 30 56 Z" fill="${c}"/>`;
    case 'longish': return `<path d="M30 44 Q29 19 50 18 Q71 19 70 44 L70 57 Q66 60 62 56 L38 56 Q34 60 30 57 Z" fill="${c}"/>`;
    case 'tied': return `<circle cx="66" cy="28" r="7" fill="${c}"/><path d="M64 30 Q72 36 70 50 Q68 42 62 36 Z" fill="${c}"/>`;
    case 'messy': return `<path d="M30 46 Q27 18 50 17 Q73 18 70 46 L68 54 L32 54 Z" fill="${c}"/>`;
    default: return '';
  }
}

function frontHair(L) {
  const c = L.hair, d = L.hairDark || c;
  switch (L.style) {
    case 'slick': return `<path d="M31 40 Q30 21 50 20 Q70 21 69 40 Q66 30 58 28 Q50 26 44 29 Q36 31 31 40 Z" fill="${c}"/><path d="M44 29 Q52 25 64 31" stroke="#333" stroke-width=".8" fill="none"/>`;
    case 'bob': return `<path d="M31 42 Q32 22 50 21 Q68 22 69 42 Q63 34 56 33 Q55 29 52 29 Q46 34 38 34 Q34 36 31 42 Z" fill="${c}"/>`;
    case 'longish': return `<path d="M31 44 Q30 21 50 20 Q70 21 69 44 Q66 33 60 31 Q52 33 44 30 Q38 36 34 38 Q32 40 31 44 Z" fill="${c}"/><path d="M60 31 Q66 36 67 44" stroke="${c}" stroke-width="2" fill="none"/>`;
    case 'tied': return `<path d="M32 40 Q31 22 50 21 Q69 22 68 40 Q64 29 50 28 Q36 29 32 40 Z" fill="${c}"/><path d="M50 22 L50 28" stroke="#2c1c14" stroke-width=".6"/>`;
    case 'crop': return `<path d="M30 38 Q30 21 50 20 Q70 21 70 38 Q68 29 62 27 Q50 25 38 27 Q32 29 30 38 Z" fill="${c}"/><path d="M36 26 Q44 23 52 24 M48 23 Q58 23 64 27" stroke="${d}" stroke-width="1.3" fill="none" opacity=".7"/><path d="M30 38 L31 44 M70 38 L69 44" stroke="${c}" stroke-width="2.5"/>`;
    case 'short': return `<path d="M32 40 Q31 21 50 20 Q69 21 68 40 Q66 31 60 31 Q56 35 52 32 Q48 35 44 32 Q38 33 32 40 Z" fill="${c}"/>`;
    case 'shoulder': return `<path d="M31 44 Q31 22 50 21 Q69 22 69 44 Q66 36 63 34 L37 34 Q34 36 31 44 Z" fill="${c}"/>`;
    case 'shortbob': return `<path d="M31 44 Q31 21 50 20 Q69 21 69 42 Q60 30 48 30 Q44 34 38 34 Q33 37 31 44 Z" fill="${c}"/>`;
    case 'back': return `<path d="M31 38 Q31 20 50 19 Q69 20 69 38 Q66 26 50 25 Q34 26 31 38 Z" fill="${c}"/><path d="M38 24 Q50 21 62 24 M36 28 Q50 24 64 28" stroke="#c8c3ba" stroke-width=".8" fill="none"/>`;
    case 'messy': return `<path d="M30 44 Q29 19 50 18 Q71 19 70 44 Q68 34 64 30 L60 35 L57 29 L52 34 L48 28 L43 34 L40 29 L36 36 Q32 38 30 44 Z" fill="${c}"/>`;
    case 'gm': return `<path d="M31 42 Q30 30 35 27 Q36 34 34 42 Z M69 42 Q70 30 65 27 Q64 34 66 42 Z" fill="${c}"/><path d="M36 26 Q50 20 64 26" stroke="${c}" stroke-width="1.5" fill="none" opacity=".8"/>`;
    default: return '';
  }
}

function body(L) {
  const c = L.cloth;
  const shoulders = L.wide ? 'M6 100 Q10 72 34 68 L66 68 Q90 72 94 100 Z' : L.slim ? 'M14 100 Q18 75 37 71 L63 71 Q82 75 86 100 Z' : 'M10 100 Q14 73 35 69 L65 69 Q86 73 90 100 Z';
  const out = [`<path d="${shoulders}" fill="${c}"/>`];
  switch (L.wear) {
    case 'suit':
      out.push(`<path d="M42 69 L50 90 L58 69 Z" fill="${L.inner || '#f4f4f2'}"/>`);
      if (L.tie) out.push(`<path d="M48.5 70 L51.5 70 L53 88 L50 92 L47 88 Z" fill="${L.tie}"/>` + (L.tieStripe ? `<path d="M47.6 76 L52.4 79 M47.4 81 L52.6 84" stroke="#8aa0d0" stroke-width=".9"/>` : ''));
      out.push(`<path d="M42 69 L50 90 L40 100 L33 100 Z M58 69 L50 90 L60 100 L67 100 Z" fill="${shade(c, -12)}"/>`);
      break;
    case 'knit':
      out.push(`<path d="M40 69 Q50 76 60 69" stroke="${shade(c, -18)}" stroke-width="3" fill="none"/>`);
      out.push(`<g stroke="${shade(c, -10)}" stroke-width=".8">${[24, 32, 68, 76].map(x => `<path d="M${x} 82 L${x} 100"/>`).join('')}</g>`);
      break;
    case 'jacket':
      out.push(`<path d="M40 69 L50 86 L60 69 L60 100 L40 100 Z" fill="${L.inner}"/>`);
      out.push(`<path d="M40 69 L50 86 L42 100 L34 100 Z M60 69 L50 86 L58 100 L66 100 Z" fill="${shade(c, -14)}"/>`);
      break;
    case 'blouse':
      out.push(`<path d="M41 68 L50 76 L44 79 Z M59 68 L50 76 L56 79 Z" fill="${shade(c, 12)}" stroke="${shade(c, -15)}" stroke-width=".6"/><path d="M50 76 L50 100" stroke="${shade(c, -15)}" stroke-width=".6"/>`);
      break;
    case 'cardigan':
      out.push(`<path d="M41 69 L50 80 L59 69 L57 100 L43 100 Z" fill="${L.inner}"/><path d="M41 69 L46 76 L42 77 Z M59 69 L54 76 L58 77 Z" fill="#fff" stroke="#c9c9c4" stroke-width=".5"/>`);
      out.push(`<circle cx="45" cy="88" r="1" fill="#c9b37a"/><circle cx="45" cy="95" r="1" fill="#c9b37a"/>`);
      break;
    case 'tweed':
      out.push(`<path d="M42 69 L50 86 L58 69 Z" fill="#efeae0"/><path d="M48.5 70 L51.5 70 L52.5 84 L50 87 L47.5 84 Z" fill="${L.tie}"/>`);
      out.push(`<g fill="${shade(c, 18)}" opacity=".55">${Array.from({ length: 22 }, (_, i) => `<circle cx="${14 + (i * 37) % 72}" cy="${76 + (i * 13) % 22}" r=".8"/>`).join('')}</g>`);
      out.push(`<path d="M42 69 L50 86 L41 100 L34 100 Z M58 69 L50 86 L59 100 L66 100 Z" fill="${shade(c, -12)}"/>`);
      break;
    case 'leather':
      out.push(`<path d="M42 69 L50 78 L58 69 L57 100 L43 100 Z" fill="${L.inner}"/><path d="M42 69 L48 100 M58 69 L52 100" stroke="#3a3a3e" stroke-width="1.2"/><path d="M36 74 L42 70 L45 82 Z M64 74 L58 70 L55 82 Z" fill="#2b2b2f"/>`);
      break;
    case 'tails':
      out.push(`<path d="M41 69 L50 90 L59 69 L58 100 L42 100 Z" fill="${L.vest}"/><path d="M45 69 L50 78 L55 69 Z" fill="#f4f2ee"/><path d="M45.5 71 L50 73 L54.5 71 L54.5 75 L50 73 L45.5 75 Z" fill="#111"/>`);
      out.push(`<circle cx="50" cy="84" r=".9" fill="#d8c07a"/><circle cx="50" cy="91" r=".9" fill="#d8c07a"/>`);
      break;
    default: break;
  }
  return out.join('');
}

// 目・眉・口
function features(L, face) {
  const big = L.young;
  const ey = 46, ex1 = 43, ex2 = 57;
  const eye = (x, h = big ? 2.9 : 2.4) => `<ellipse cx="${x}" cy="${ey}" rx="${big ? 2.2 : 1.9}" ry="${h}" fill="#241a16"/>` + (big ? `<circle cx="${x + 0.7}" cy="${ey - 1}" r=".7" fill="#fff"/>` : '');
  const brow = (x, dy1, dy2) => `<path d="M${x - 4} ${39 + dy1} L${x + 4} ${39 + dy2}" stroke="${L.old ? L.hair : '#2a1d16'}" stroke-width="${L.old ? 1.8 : 1.5}" stroke-linecap="round"/>`;
  const out = [];
  switch (face) {
    case 'smile':
      out.push(`<path d="M${ex1 - 2.5} ${ey + 0.5} Q${ex1} ${ey - 2.5} ${ex1 + 2.5} ${ey + 0.5} M${ex2 - 2.5} ${ey + 0.5} Q${ex2} ${ey - 2.5} ${ex2 + 2.5} ${ey + 0.5}" stroke="#241a16" stroke-width="1.4" fill="none" stroke-linecap="round"/>`);
      out.push(brow(ex1, -0.5, -1), brow(ex2, -1, -0.5));
      out.push(`<path d="M44.5 56 Q50 61.5 55.5 56 Q50 58.5 44.5 56 Z" fill="#8a3b34"/>`);
      break;
    case 'angry':
      out.push(eye(ex1, 1.7), eye(ex2, 1.7));
      out.push(brow(ex1, -1, 2), brow(ex2, 2, -1));
      out.push(`<path d="M45 58.5 Q50 55.5 55 58.5" stroke="#6b2c26" stroke-width="1.4" fill="none" stroke-linecap="round"/>`);
      break;
    case 'sad':
      out.push(eye(ex1, 2), eye(ex2, 2));
      out.push(brow(ex1, 1.5, -1), brow(ex2, -1, 1.5));
      out.push(`<path d="M46 58.5 Q50 56 54 58.5" stroke="#6b2c26" stroke-width="1.2" fill="none" stroke-linecap="round"/>`);
      break;
    case 'surprised':
      out.push(`<ellipse cx="${ex1}" cy="${ey}" rx="2.4" ry="3.2" fill="#fff"/><ellipse cx="${ex2}" cy="${ey}" rx="2.4" ry="3.2" fill="#fff"/>`);
      out.push(`<circle cx="${ex1}" cy="${ey}" r="1.4" fill="#241a16"/><circle cx="${ex2}" cy="${ey}" r="1.4" fill="#241a16"/>`);
      out.push(brow(ex1, -3, -3.5), brow(ex2, -3.5, -3));
      out.push(`<ellipse cx="50" cy="57.5" rx="2.2" ry="2.8" fill="#6b2c26"/>`);
      break;
    case 'thinking':
      out.push(`<ellipse cx="${ex1 + 1}" cy="${ey}" rx="1.8" ry="2.2" fill="#241a16"/><ellipse cx="${ex2 + 1}" cy="${ey}" rx="1.8" ry="2.2" fill="#241a16"/>`);
      out.push(brow(ex1, 0, 0), brow(ex2, -2.5, -1));
      out.push(`<path d="M46.5 57.5 L53 56.5" stroke="#6b2c26" stroke-width="1.2" stroke-linecap="round"/>`);
      break;
    case 'worried':
      out.push(eye(ex1, 2.2), eye(ex2, 2.2));
      out.push(brow(ex1, 1, -1.5), brow(ex2, -1.5, 1));
      out.push(`<path d="M45.5 57.5 Q47.5 56 50 57.5 Q52.5 59 54.5 57.5" stroke="#6b2c26" stroke-width="1.2" fill="none" stroke-linecap="round"/>`);
      break;
    default:
      out.push(eye(ex1), eye(ex2));
      out.push(brow(ex1, 0, 0), brow(ex2, 0, 0));
      out.push(`<path d="M46.5 57 Q50 58.3 53.5 57" stroke="#6b2c26" stroke-width="1.2" fill="none" stroke-linecap="round"/>`);
  }
  // 鼻
  out.push(`<path d="M50 48 Q49 52 50.5 53" stroke="${SKIN_SHADE}" stroke-width="1" fill="none"/>`);
  return out.join('');
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = v => Math.max(0, Math.min(255, v + amt));
  const r = f(n >> 16), g = f((n >> 8) & 255), b = f(n & 255);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

// 仕草の文から表情を推測する（AI が表情を返さなかったとき用）
export function faceFromGesture(g) {
  const t = String(g || '');
  if (/笑|微笑|ほほえ|にっこり|にこ|頬を緩/.test(t)) return 'smile';
  if (/睨|にら|眉をつり|声を荒|机を叩|拳|苛立|いらだ|怒/.test(t)) return 'angry';
  if (/うつむ|俯|涙|肩を落|目を伏|悲し|沈ん/.test(t)) return 'sad';
  if (/目を見開|驚|息をのみ|息を呑|身を引/.test(t)) return 'surprised';
  if (/顎に手|腕を組|考え|首をかし|首を傾|視線を落とし/.test(t)) return 'thinking';
  if (/不安|おずおず|おそるおそる|恐る恐る|戸惑|唇を噛|手を握り/.test(t)) return 'worried';
  return 'normal';
}
