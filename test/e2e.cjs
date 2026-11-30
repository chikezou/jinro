// 画面の通しテスト（ダミー接続）。 python3 -m http.server 8765 を起動してから：
// node test/e2e.cjs
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);
const OUT = process.env.SHOTS || '/tmp/shots';

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const p = await b.newPage({ viewport: { width: 1280, height: 860 } });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('http://localhost:8765/');
  await p.screenshot({ path: OUT + '/0-start.png' });
  const idle = () => p.waitForFunction(() => !window.__game.busy);
  const click = async t => { await p.getByRole('button', { name: t }).first().click(); await idle(); await p.waitForTimeout(80); };
  await click('探偵として観戦する');
  await p.screenshot({ path: OUT + '/1-prologue.png' });
  await click('初夜へ');
  await click('朝を迎える');
  await click('議論を続ける');
  await click('議論を続ける');
  await p.selectOption('#board select:not(.gsel)', 'ren');
  await p.getByRole('button', { name: '指名する' }).click();
  await p.getByRole('button', { name: '確定' }).click();
  await p.fill('#ask-input', '霊媒師は何が分かるのですか？');
  await p.press('#ask-input', 'Enter');
  await idle();
  await p.screenshot({ path: OUT + '/2-day1.png' });
  await click('投票へ');
  await p.screenshot({ path: OUT + '/3-vote.png' });
  for (let i = 0; i < 80; i++) {
    const acts = await p.evaluate(() => window.__game.actions());
    const s = await p.evaluate(() => ({ t: window.__game.s.talks, ph: window.__game.s.phase }));
    if (acts.includes('aftertalk')) break;
    const map = { night0: '初夜へ', morning: '朝を迎える', night: '夜へ', reveal: '結果を見る' };
    if (acts.includes('talk')) await click(s.t < 2 ? '議論を続ける' : '投票へ');
    else if (acts[0] === 'vote') await click(s.ph === 'revote' ? '決選投票へ' : '投票をやり直す');
    else await click(map[acts[0]]);
  }
  await p.fill('#ask-input', '石田さん、最後の投票の理由は？');
  await p.press('#ask-input', 'Enter');
  await idle();
  await p.screenshot({ path: OUT + '/4-end.png' });
  await p.reload();
  await p.waitForTimeout(300);
  const len = await p.evaluate(() => window.__game.s && window.__game.s.log.length);
  await p.setViewportSize({ width: 390, height: 800 });
  await p.screenshot({ path: OUT + '/5-mobile.png' });
  await p.getByRole('button', { name: '設定' }).click();
  await p.getByLabel('OpenRouter にログインして使う').check();
  await p.screenshot({ path: OUT + '/6-settings.png' });
  console.log('再読み込み後のログ件数', len, ' エラー', errs);
  await b.close();
})();
