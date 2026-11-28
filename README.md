# LoopMaker

ポチポチするだけで15秒ループ曲を作り、ジャケットとタイトルを付けて、縦長動画として TikTok / Instagram / X に投稿できるブラウザアプリ。

- 設計: `docs/superpowers/specs/2026-11-28-loop-maker-design.md`
- 実装計画: `docs/superpowers/plans/2026-11-28-loop-maker.md`

## テスト

```bash
npm test
```

`tests/*.test.js` は Node だけで動きます。`tests/browser/` は Playwright（Chromium）を使うブラウザテストです。
