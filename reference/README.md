# 元になった WorldOS 版

- ワールド：https://worldos.cc/worlds/yang-guan-ren-lang-shi-jian-fan-1ee827 （version 3、2026-11-28 時点）
- 事件進行盤アプリ：https://worldos.cc/apps/hidden-role-case-board

移植先：
- システムプロンプトの人物設定・口調・呼び方・外見・用語の言い換え・ルール → `js/data.js`、`js/prompts.js`
- 終幕と感想戦の手順、俳優としての素顔 → `js/script.js`、`js/data.js` の `actor`
- 事件進行盤のロジック（配役・投票・決選投票・夜・勝敗・探偵の得点） → `js/engine.js`

原文は WorldOS の MCP（`get_remixable_world_prompt`、`get_owned_app`）で取得できる。
