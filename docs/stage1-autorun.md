# 全自動の素材づくり（ユーザーの PC の Claude Code 用）

目的: ジャンル名を伝えるだけで、曲の生成から、分離、ループ化、ミキサーでの試聴の準備までを、確認なしで最後まで進める。
ユーザーへの連絡は、最後の「できたよ」だけにする。

## 使い方（ユーザー）
`C:\Users\kanek\loop-music` で `claude` を起動し、次の1行を送る。

```text
docs/stage1-autorun.md を読んで、ジャンル「hiphop」の素材を全自動で作って
```

ジャンルは `hiphop`、`lofi`、`pop`、`edm`、`citypop` から選ぶ（`tools/stems/genres.json` に、テンポ、調、スタイルがある）。

## 事前設定（初回だけ）
確認の画面を出さないために、`C:\Users\kanek\loop-music\.claude\settings.local.json` を作る。内容は `docs/claude-local-settings.json`
と同じ。書き方が受け付けられない場合は、Claude Code の `/permissions` で、同じ項目を許可する。

## 手元の Claude へ（以下が、作業の指示）
あなたは、LoopMaker のループ素材を、ジャンル「<genre>」で、全自動で作る。ユーザーに確認せず、最後まで進める。最後に、
「できたよ」と、聴く URL を伝える。

1. **準備**: `C:\Users\kanek\loop-music\loop-maker` で `git pull` して最新にする。`docs/stems-runbook.md` と
   `tools/stems/genres.json` を読む。仮想環境 `.venv-stems` を有効化し、`PYTHONPATH=tools/stems` を設定する。
2. **モデル**: ace-music の `get_skill` を読み、`get_account` でモデルとプランを確認する。ACE-Step v1.5（XL があれば XL）が
   使えるなら、それを使う。なければ `acemusic-v1`（有料プランが有効な間だけ商用可）。使ったモデル名とプラン名を記録する。
3. **生成**: `genres.json` の「<genre>」の `styles`（6個）を1つずつ、`create_song`（インストゥルメンタル、`duration_sec` 120、
   歌詞は構成のタグのみ）で、**6回**呼ぶ（1回で2曲、合計12曲）。生成の合計は、**10回まで**。
4. **取得**: `get_song` で、完成を確認する（20〜30秒おき、1分あたり60回の上限に注意）。`download_song` で、**format を wav**
   にして、`assets-src/<genre>/songs/` に `t1.wav`、`t2.wav`、… の名前で保存する（MP3 を分離すると、音が悪くなるため）。
   WAV がない曲は、ACE Music が FLAC を返す。FLAC は、そのまま `tN.flac` で保存してよい（劣化のない音なので、変換しない）。
   WAV も FLAC も取れない曲だけ、`tN.mp3` を使う。
5. **来歴**: `assets-src/<genre>/songs.json` を作る（`song_id`、`model`、`generation_date`、`plan`、`prompt`。形式は
   `docs/stems-runbook.md` の「songs.json」）。
6. **自動処理**: `python -m stems.auto --genre <genre>` を実行する（分離、候補、自動選択、ビルド、`READY.md`）。
   - 終了コード 2 で、理由が「使える曲が足りない」なら、**追加で最大4回**まで `create_song` を呼び（合計10回まで）、
     手順4〜6を繰り返す。それ以外の失敗は、直そうとせず、そのままユーザーに報告する。
7. **試聴の準備**: `node tools/local-preview.mjs --genre <genre> --loops assets-src/<genre>/out` を、バックグラウンドで起動する。
8. **連絡**: ユーザーに、次の形で、短く伝える。
   - 「できたよ。聴いてね: http://localhost:8080/?loops=<genre>」
   - 使えた曲数 / 外れた曲数（理由は一言）、パートの割り当て（`READY.md` の要約）。

**禁止**: `git commit`、`git push`、`public/` への書き込み、`create_song` の合計10回超え、生成した音を `assets-src/` の外へ
置くこと。ACE 由来の音は、運営の返事とゲートのファイルが揃うまで、`assets-src/` の外に出さない。
