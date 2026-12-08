# LoopMaker

ポチポチするだけで15秒ループ曲を作り、ジャケットとタイトルを付けて、縦長動画として TikTok / Instagram / X に投稿できるブラウザアプリ。

- 設計: `docs/superpowers/specs/2026-11-28-loop-maker-design.md`
- 実装計画: `docs/superpowers/plans/2026-11-28-loop-maker.md`

## テスト

```bash
npm test
```

`tests/*.test.js` は Node だけで動きます。`tests/browser/` は Playwright（Chromium）を使うブラウザテストです。

## ファイル構成と公開（Cloudflare Pages）

| パス | 内容 |
|---|---|
| `public/` | 公開するアプリ本体（HTML / JS / CSS / アイコン / ffmpeg）。**ここだけ**が公開される |
| `functions/`, `paylib/` | 課金・ログイン用のサーバー処理（Cloudflare Pages Functions） |
| `supabase/` | 会員テーブルの SQL |
| `docs/`, `tests/` | 設計書・計画書・テスト（公開されない） |

Cloudflare Pages の設定: Framework preset は `None`、**Build command は `node --test tests/gates.test.js`**（ACE Music の返事が届く前に、ACE 由来の音が入ったまま公開されそうになると、公開を失敗させる安全装置です）、**Build output directory は `public`**。`functions/` はリポジトリ直下に置いたままで動きます。

Cloudflare Pages は1ファイル 25 MiB までのため、約31MBの `ffmpeg-core.wasm` は `public/vendor/ffmpeg/core/ffmpeg-core.wasm.part0` と `.part1` の2つに分けてあります（`public/src/video.js` が読み込み時に結合します）。`tests/deploy.test.js` が25 MiBを超えるファイルが `public/` に入っていないか確認します。

## 環境変数

ログインと課金のサーバー側（`functions/api/`、Cloudflare Pages Functions）は、鍵を環境変数から読みます。リポジトリには鍵を置きません。ホスティング先のプロジェクト設定に入れてください。

| 名前 | 内容 |
| --- | --- |
| `SITE_URL` | 公開URL（例 `https://loopmaker.pages.dev`）。Stripe の戻り先に使う |
| `STRIPE_SECRET_KEY` | Stripe のシークレットキー（または制限付きキー） |
| `STRIPE_PRICE_ID` | 月額プランの Price ID（`price_...`） |
| `STRIPE_WEBHOOK_SECRET` | Webhook の署名シークレット（`whsec_...`）。送信先は `/api/stripe-webhook` |
| `SUPABASE_URL` | Supabase のプロジェクトURL |
| `SUPABASE_ANON_KEY` | Supabase の公開（anon）キー |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase の service_role キー（秘密。サーバーだけで使う） |

ブラウザに入れてよい公開値は `config.js` の `SUPABASE_URL` と `SUPABASE_ANON_KEY`（anon キーのみ）、価格表示の `PRICE_JPY` です。`supabase/schema.sql` を Supabase の SQL Editor で1回実行すると会員テーブルができます。Supabase の「Redirect URLs」に公開URLを追加してください。ログインメールのテンプレート（Magic Link）には、リンクに加えて 6桁コード `{{ .Token }}` を載せてください（iPhone のホーム画面アプリやメールアプリ内ブラウザではリンクから戻れないため、コード入力でログインします）。`tokushoho.html` の【要入力】は公開前に埋めてください。
