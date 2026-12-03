// 参加モードの画面テスト（ダミー接続）。python3 -m http.server 8765 を起動してから：
// node test/e2e-player.cjs
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);
const OUT = process.env.SHOTS || '/tmp/shots';

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const p = await b.newPage({ viewport: { width: 1280, height: 860 } });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('dialog', d => d.dismiss());
  await p.goto('http://localhost:8765/');
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  const idle = () => p.waitForFunction(() => !window.__game.busy);
  const click = async t => { await p.getByRole('button', { name: new RegExp('^' + t) }).first().click(); await idle(); await p.waitForTimeout(60); };
  const confirm = async () => { await p.getByRole('button', { name: '確定' }).click(); await p.waitForTimeout(150); await idle(); };
  await p.fill('#start-name', 'ケン');
  await p.fill('#start-intro', 'ケンです。会社員をしています。');
  await p.screenshot({ path: OUT + '/p0-start.png' });
  await click('参加者として遊ぶ');
  if (process.env.ROLE) await p.evaluate(role => {
    const s = window.__game.s;
    const other = s.ids.find(x => x !== 'you' && s.roles[x] === role);
    if (other) { s.roles[other] = s.roles.you; s.roles.you = role; }
    s.ids.forEach(id => { delete s.knowledge[id].partners; if (s.roles[id] === 'wolf') s.knowledge[id].partners = s.ids.filter(x => x !== id && s.roles[x] === 'wolf'); });
  }, process.env.ROLE);
  await p.screenshot({ path: OUT + '/p1-prologue.png' });
  let counterSeen = 0;
  let spoke = false, claimed = false, voted = 0, nights = 0, dice = false;
  for (let i = 0; i < 150; i++) {
    const a = await p.evaluate(() => window.__game.actions());
    const s = await p.evaluate(() => ({ t: window.__game.s.talks, ph: window.__game.s.phase, can: window.__game.canSpeak(), role: window.__game.s.roles.you, day: window.__game.s.day }));
    if (a.includes('aftertalk')) break;
    if (process.env.TRACE) console.log(i, a.join(','), JSON.stringify(s));
    if (a[0] === 'human_vote' && voted === 0 && await p.locator('#controls option[value="__dice"]').count()) {
      await p.locator('#controls select').selectOption('__dice');
      const boxes = p.locator('#controls .dicepick input');
      const n = await boxes.count();
      for (let i = 0; i < n - 2; i++) await boxes.nth(i).uncheck();
      if (n >= 3 && !(await p.getByRole('button', { name: '投票する' }).isDisabled())) throw new Error('2人でも押せる');
      await boxes.nth(0).check();
      await p.getByRole('button', { name: '投票する' }).click(); await confirm(); voted++; dice = true; continue;
    }
    if (a[0] === 'human_vote') { await p.locator('#controls select').selectOption({ index: 1 }); await p.getByRole('button', { name: /投票する|決選投票に入れる/ }).click(); await confirm(); voted++; continue; }
    if (a[0] === 'human_night') {
      nights++;
      const act = await p.evaluate(() => window.__game.s.await.act);
      if (act === 'meeting' || act === 'attack') {
        if (await p.locator('input.whisper').count()) {
          await p.fill('input.whisper', act === 'meeting' ? '私が占い師を偽るよ。' : '名乗り出た人を狙おう。');
          await p.getByRole('button', { name: 'ささやく' }).click(); await p.waitForTimeout(150); await idle();
        }
      }
      if (nights <= 2) await p.screenshot({ path: OUT + '/p3-night-' + (process.env.ROLE || 'x') + '-' + nights + '.png' });
      await click(act === 'meeting' ? '相談を終える' : '決める');
      continue;
    }
    if (a[0] === 'human_counter') {
      counterSeen++;
      await p.screenshot({ path: OUT + '/p2-counter-' + (process.env.ROLE || 'x') + '.png' });
      if (['wolf', 'madman', 'seer', 'medium'].includes(process.env.ROLE || '')) {
        await click('名乗る'); await p.fill('#ask-input', '私こそが本物です。'); await p.click('#ask button[type=submit]');
      } else await click('名乗らない');
      await idle(); continue;
    }
    if (a[0] === 'human_last_words') { await p.fill('#ask-input', 'あとは頼んだよ。'); await p.press('#ask-input', 'Enter'); await p.waitForTimeout(300); const still = await p.evaluate(() => window.__game.s.await && window.__game.s.await.kind); if (still !== 'last_words') errs.push('最後の言葉が Enter で送られた'); await p.click('#ask button[type=submit]'); await idle(); continue; }
    if (a.includes('talk')) {
      if (s.can && !spoke) {
        await p.fill('#ask-input', 'ユウトさん、さっきの発言の根拠を教えてください。');
        if (s.role === 'seer' && s.day >= 1) { await click('役職を名乗る…'); claimed = true; }
        await p.press('#ask-input', 'Enter'); await idle(); spoke = true;
        await p.screenshot({ path: OUT + '/p2-day-' + (process.env.ROLE || 'x') + '.png' });
      }
      await click(s.t < 2 ? '議論を続ける' : '投票へ'); continue;
    }
    const map = { night0: '初夜へ', morning: '朝を迎える', night: '夜へ', reveal: '結果を見る', vote: s.ph === 'revote' ? '決選投票へ' : '投票をやり直す' };
    await click(map[a[0]]);
  }
  await p.fill('#ask-input', '石田さん、私のことどう思ってました？');
  await p.press('#ask-input', 'Enter');
  await idle();
  await p.screenshot({ path: OUT + '/p4-end.png' });
  const res = await p.evaluate(() => ({ revealed: window.__game.s.revealed, mine: window.__game.s.log.filter(e => e.who === 'you').length, leaver: window.__game.s.leaver, role: window.__game.s.roles.you, firstTimeAfter: JSON.parse(localStorage.getItem('jinro.settings.v1') || '{}').firstTime, explainLines: window.__game.s.log.filter(e => /種明かし/.test(e.text || '')).length, nightcards: document.querySelectorAll('.nightcard').length }));
  console.log('対抗確認', counterSeen, 'サイコロ', dice, '結果', res, '投票', voted, '夜', nights, '名乗り', claimed, 'エラー', errs);
  await b.close();
})();
