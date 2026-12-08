import { L, getLang, setLang } from './i18n.js';
import { GENRES, getGenre, barsOf } from './genres.js';
import { createStarterSong, createEmptySong, randomizeSong, setCell, isEmpty, STEPS } from './song.js';
import { renderLoop, createPlayer, prepareGenre } from './audio.js';
import { isGenreUnlocked } from './access.js';
import { loadDraft, saveDraft } from './storage.js';
import { drawJacket, preloadJackets, JACKET_IMAGES, TEXT_COLORS, recommendedJacket } from './jacket.js';
import { generateTitle, resolveTitle, TITLE_MAX } from './titles.js';
import { drawFrame } from './videoFrame.js';
import { shareVideo, saveVideo } from './share.js';
import { WATERMARK_FOR_FREE, PRICE_JPY, UNLOCK_ALL_GENRES } from '../config.js';
import * as billing from './billing.js';
import { PARTS as MIX_PARTS, defaultMix, randomMix, isValidMix } from './loops/manifest.js';
import { loadManifest, loadLoop } from './loops/loader.js';
import { createMixer, renderMix } from './loops/mixer.js';

const PARTS = [
  { id: 'kick', ja: 'キック', en: 'Kick' },
  { id: 'snare', ja: 'スネア', en: 'Snare' },
  { id: 'hat', ja: 'ハイハット', en: 'Hi-hat' },
  { id: 'bass', ja: 'ベース', en: 'Bass' },
  { id: 'chords', ja: 'コード', en: 'Chords' },
  { id: 'melody', ja: 'メロディ', en: 'Melody' },
];
const BASS_LABEL = ['R', '5', '8'];
// Dev/preview flag: ?loops=lofi,pop opens those genres as loop mixers if loops exist for them (tools/local-preview.mjs prints such a URL).
const LOOPS_FLAG = new Set((new URLSearchParams(globalThis.location?.search ?? '').get('loops') ?? '').split(',').filter(Boolean));
const usesLoops = (g) => g.engine === 'loops' || LOOPS_FLAG.has(g.id);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) el.append(kid);
  return el;
}

const getCell = (song, part, step) => (part === 'kick' || part === 'snare' || part === 'hat' ? song.drums[part][step] : song[part][step]);
const clamp20 = (s) => Array.from(s).slice(0, TITLE_MAX).join('');

export function createApp(root, options = {}) {
  const getEntitlement = options.getEntitlement ?? billing.getEntitlement;
  const pay = {
    isLoggedIn: options.isLoggedIn ?? billing.isLoggedIn,
    sendMagicLink: options.sendMagicLink ?? billing.sendMagicLink,
    verifyEmailCode: options.verifyEmailCode ?? billing.verifyEmailCode,
    startCheckout: options.startCheckout ?? billing.startCheckout,
    openPortal: options.openPortal ?? billing.openPortal,
  };
  const exportVideo = options.exportVideo ?? ((args) => import('./video.js').then((m) => m.exportMp4(args)));
  const state = { screen: 'genre', draft: null, entitlement: { member: false }, prompt: false, email: '', code: '', codeSent: false, notice: '', playing: false, rendering: false, missing: [], export: null };
  let ctx = null;
  let player = null;
  let rebuildTimer = null;
  let raf = 0;
  let mixer = null; // loops genres: the live mixer
  let manifest = null; // loops genres: the open genre's manifest

  const draftGenreId = (d) => (d.mix ? d.genreId : d.song.genreId);
  const genreOf = () => getGenre(draftGenreId(state.draft));
  const persist = () => {
    saveDraft(state.draft);
    if (state.export && state.export.phase !== 'working') state.export = null; // the video no longer matches the draft
  };

  async function doExport() {
    const draft = state.draft;
    const genre = genreOf();
    ensurePlayer(); // iOS only lets an AudioContext start inside the tap, so unlock it before any await
    ctx.resume?.();
    stopNow();
    state.export = { phase: 'working' };
    render();
    try {
      await preloadJackets(); // the video frame needs the decoded photo
      if (draft.mix) { // a video made only of loops that failed to load would be silent: refuse it
        const chosen = MIX_PARTS.filter((p) => draft.mix[p]);
        const lost = await findMissing(genre.id, draft.mix);
        if (chosen.length > 0 && lost.length === chosen.length) throw new Error('every chosen loop failed to load');
      }
      const audio = draft.mix ? await renderMix(genre.id, draft.mix) : await renderLoop(draft.song, genre);
      const title = resolveTitle(draft.title, genre, getLang(), Math.random);
      const watermark = WATERMARK_FOR_FREE && !state.entitlement.member;
      const blob = await exportVideo({
        audio, audioContext: ctx,
        drawFrame: (c, t) => drawFrame(c, t, { title, jacket: draft.jacket, watermark }),
        onProgress: (p) => { const el = document.getElementById('export-progress'); if (el) el.value = p; },
      });
      state.export = { phase: 'done', blob, title };
    } catch (e) {
      console.warn('export failed', e);
      state.export = { phase: 'error' };
    }
    render();
  }

  async function doShare() {
    const { blob, title } = state.export;
    const result = await shareVideo(blob, title);
    state.export = { ...state.export, result };
    render();
  }

  function doSave() {
    const { blob, title } = state.export;
    state.export = { ...state.export, result: saveVideo(blob, title) };
    render();
  }

  const SHARE_MESSAGE = {
    shared: () => L('共有しました', 'Shared'),
    downloaded: () => L('動画を保存しました。TikTok / Instagram / X のアプリから投稿してね', 'Video saved. Post it from the TikTok / Instagram / X app'),
    cancelled: () => L('共有をキャンセルしました', 'Share cancelled'),
  };

  function renderExport(empty, hint = L('マスをポチポチして曲を作ろう', 'Tap some cells to make a song')) {
    const ex = state.export;
    if (ex?.phase === 'working') {
      return h('div', { class: 'bar export' }, h('p', {}, L('動画を作っています…', 'Making your video…')), h('progress', { id: 'export-progress', max: '1', value: '0' }));
    }
    if (ex?.phase === 'done') {
      return h('div', { class: 'bar export' },
        h('button', { id: 'share-btn', class: 'primary', onclick: doShare }, L('シェアする', 'Share')),
        h('button', { id: 'save-btn', onclick: doSave }, L('動画を保存', 'Save video')),
        ex.result ? h('p', { id: 'share-status' }, SHARE_MESSAGE[ex.result]()) : '',
        h('div', { id: 'tiktok-guide', class: 'guide' },
          h('strong', {}, L('TikTok に投稿するには', 'To post on TikTok')),
          h('ol', {},
            h('li', {}, L('「動画を保存」を押す', 'Tap "Save video"')),
            h('li', {}, L('TikTok を開いて、下の「＋」を押す', 'Open TikTok and tap the "+" at the bottom')),
            h('li', {}, L('右下の「アップロード」から、保存した動画を選ぶ', 'Tap "Upload" at the bottom right and pick the saved video')))));
    }
    return h('div', { class: 'bar export' },
      h('button', { id: 'export-btn', class: 'primary', disabled: empty, onclick: () => (options.onExport ? options.onExport(state.draft) : doExport()) }, L('動画を作る', 'Make video')),
      ex?.phase === 'error' ? h('p', { id: 'export-error' }, L('動画を作れませんでした。もう一度ためしてね', 'Could not make the video. Please try again')) : '',
      h('p', { id: 'export-hint', hidden: !empty }, hint));
  }

  function newDraft(genre) {
    return {
      song: createStarterSong(genre),
      jacket: recommendedJacket(genre),
      title: { mode: 'random', text: generateTitle(genre, getLang(), Math.random) },
    };
  }

  function ensurePlayer() {
    // iOS treats Web Audio as "ambient" and the silent switch mutes it; ask for "playback" (Safari 17+).
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* unsupported */ }
    if (!ctx) {
      ctx = new AudioContext({ sampleRate: 44100 });
      player = createPlayer(ctx);
    }
    return player;
  }

  let playRequest = 0;
  async function playNow() {
    const p = ensurePlayer();
    const mine = ++playRequest;
    if (!state.playing) { state.rendering = true; render(); } // rich genres take a few seconds on a phone: show it
    let buf;
    try {
      buf = await renderLoop(state.draft.song, genreOf());
    } catch (e) {
      if (mine === playRequest) { state.rendering = false; render(); }
      throw e;
    }
    if (mine !== playRequest) return; // Back / Stop / export / a newer edit happened while rendering
    await p.start(buf);
    if (mine !== playRequest) { p.stop(); return; }
    state.rendering = false;
    state.playing = true;
    tick();
  }

  async function playMix() {
    ensurePlayer(); // the AudioContext is created and resumed inside the tap
    ctx.resume?.();
    const mine = ++playRequest;
    state.rendering = true; render();
    mixer ??= createMixer(ctx);
    try {
      await mixer.load(draftGenreId(state.draft));
      await mixer.setMix(state.draft.mix);
      if (mine !== playRequest) return;
      await mixer.start();
      if (mine !== playRequest) { mixer.stop(); return; }
      state.rendering = false;
      state.playing = true;
      tick();
    } catch (e) {
      if (mine === playRequest) { state.rendering = false; render(); }
      throw e;
    }
  }

  function stopNow() {
    playRequest++;
    state.rendering = false;
    clearTimeout(rebuildTimer);
    player?.stop();
    mixer?.stop();
    state.playing = false;
    cancelAnimationFrame(raf);
    root.querySelectorAll('.playhead').forEach((c) => c.classList.remove('playhead'));
  }

  function tick() {
    cancelAnimationFrame(raf);
    if (state.draft?.mix) {
      if (!state.playing || !mixer?.playing) return;
      const bar = document.getElementById('loop-progress');
      if (bar) bar.value = mixer.position();
      raf = requestAnimationFrame(tick);
      return;
    }
    if (!state.playing || !player?.playing) return;
    const step = Math.floor(player.position() * barsOf(genreOf()) * STEPS) % STEPS;
    root.querySelectorAll('.cell').forEach((c) => c.classList.toggle('playhead', Number(c.dataset.step) === step));
    raf = requestAnimationFrame(tick);
  }

  function onSongChanged() {
    persist();
    if (state.playing || state.rendering) { // re-render so the sound always matches the grid
      clearTimeout(rebuildTimer);
      rebuildTimer = setTimeout(playNow, 250);
    }
    render();
  }

  function cycle(part, step) {
    const song = state.draft.song;
    const cur = getCell(song, part, step);
    let next;
    if (part === 'bass') next = cur === null ? 0 : cur >= 2 ? null : cur + 1;
    else if (part === 'melody') next = cur === null ? 0 : cur + 1 >= genreOf().scale.length ? null : cur + 1;
    else next = !cur;
    state.draft = { ...state.draft, song: setCell(song, part, step, next) };
    onSongChanged();
  }

  function cellLabel(part, v) {
    if (part === 'bass') return v === null ? '' : BASS_LABEL[v];
    if (part === 'melody') return v === null ? '' : String(v + 1);
    return '';
  }

  function renderGenres() {
    return h('section', { id: 'genres' },
      h('h2', {}, L('ジャンルをえらぶ', 'Pick a genre')),
      UNLOCK_ALL_GENRES ? h('p', { id: 'demo-note', class: 'note' }, L('お試し公開中：すべてのジャンルを自由に使えます', 'Trial period: every genre is open')) : '',
      h('div', { class: 'genre-list' }, GENRES.map((g) => {
        const locked = !isGenreUnlocked(g, state.entitlement);
        return h('button', {
          class: `genre-btn${locked ? ' locked' : ''}`, 'data-genre': g.id,
          onclick: () => {
            if (locked) { state.prompt = true; render(); return; }
            openGenre(g);
          },
        }, h('span', { class: 'genre-name' }, `${locked ? '🔒 ' : ''}${L(g.name.ja, g.name.en)}`), h('span', { class: 'genre-bpm' }, `${g.bpm} BPM`));
      })));
  }

  async function onVerify() {
    state.notice = '';
    try {
      await pay.verifyEmailCode(state.email, state.code);
      state.codeSent = false;
      state.code = '';
      refreshEntitlement(0);
    } catch {
      state.notice = L('コードが違うか、期限が切れています。もう一度ためしてね', 'The code is wrong or has expired. Please try again');
    }
    render();
  }

  async function onUpgrade() {
    state.notice = '';
    try {
      if (pay.isLoggedIn()) { await pay.startCheckout(); return; }
      await pay.sendMagicLink(state.email);
      state.codeSent = true;
      state.notice = L('メールを送りました。届いた6桁のコードを入力するか、メールのリンクを開いてね', 'We sent an email. Enter the 6-digit code from it, or open the link');
    } catch {
      state.notice = L('うまくいきませんでした。メールアドレスを確かめてもう一度ためしてね', 'Something went wrong. Check your email address and try again');
    }
    render();
  }

  async function onManage() {
    try { await pay.openPortal(); } catch { state.notice = L('管理ページを開けませんでした', 'Could not open the billing page'); render(); }
  }

  function renderPrompt() {
    const loggedIn = pay.isLoggedIn();
    return h('div', { id: 'member-prompt', class: 'prompt', role: 'dialog' },
      h('p', {}, L('このジャンルは月額会員のみ。会員になるとすべてのジャンルが使えます。', 'This genre is for members. Join to unlock every genre.')),
      h('p', { id: 'member-price' }, L(`月額 ¥${PRICE_JPY}（税込）`, `¥${PRICE_JPY} / month (tax included)`)),
      loggedIn ? '' : h('input', {
        id: 'login-email', type: 'email', autocomplete: 'email', value: state.email, placeholder: L('メールアドレス', 'Email address'), 'aria-label': L('メールアドレス', 'Email address'),
        oninput: (e) => { state.email = e.target.value; },
      }),
      !loggedIn && state.codeSent ? h('input', {
        id: 'login-code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '10', value: state.code,
        placeholder: L('6桁のコード', '6-digit code'), 'aria-label': L('6桁のコード', '6-digit code'), oninput: (e) => { state.code = e.target.value; },
      }) : '',
      !loggedIn && state.codeSent ? h('button', { id: 'verify-btn', class: 'primary', onclick: onVerify }, L('コードでログイン', 'Log in with code')) : '',
      h('button', { id: 'upgrade-btn', class: 'primary', onclick: onUpgrade }, loggedIn ? L('会員になる', 'Become a member') : L('ログインして会員になる', 'Log in to join')),
      state.notice ? h('p', { id: 'member-notice' }, state.notice) : '',
      h('p', {}, h('a', { href: '/tokushoho.html' }, L('特定商取引法に基づく表記', 'Legal notice (Japan)'))),
      h('button', { id: 'member-close', onclick: () => { state.prompt = false; state.notice = ''; render(); } }, L('とじる', 'Close')));
  }

  function playButton() {
    return h('button', {
      id: 'play', class: 'primary', disabled: state.rendering, 'aria-busy': state.rendering ? 'true' : false,
      onclick: () => (state.playing ? (stopNow(), render()) : (state.draft.mix ? playMix() : playNow()).then(render)),
    }, state.rendering ? L('音を作っています…', 'Preparing sound…') : state.playing ? L('■ とめる', '■ Stop') : L('▶ さいせい', '▶ Play'));
  }

  const MIX_LABEL = { drums: { ja: 'ドラム', en: 'Drums' }, bass: { ja: 'ベース', en: 'Bass' }, keys: { ja: 'キーボード', en: 'Keys' }, lead: { ja: 'リード', en: 'Lead' } };

  // "part:variant" of every chosen loop that cannot be loaded (this also warms the loader's cache)
  async function findMissing(genreId, mix) {
    const lost = [];
    await Promise.all(MIX_PARTS.map(async (p) => { if (mix[p] && !(await loadLoop(genreId, p, mix[p]))) lost.push(`${p}:${mix[p]}`); }));
    return lost.sort();
  }

  async function refreshMissing() {
    if (!state.draft?.mix) return;
    const mix = state.draft.mix;
    const lost = await findMissing(draftGenreId(state.draft), mix);
    if (state.draft?.mix !== mix || lost.join() === state.missing.join()) return; // the selection moved on, or nothing changed
    state.missing = lost;
    render();
  }

  function onMixChanged() {
    persist();
    if (state.playing || state.rendering) mixer?.setMix(state.draft.mix); // at the next bar line; a tap during loading is picked up by start()
    render();
    refreshMissing();
  }

  function pickVariant(part, id) {
    state.draft = { ...state.draft, mix: { ...state.draft.mix, [part]: id === 'none' ? null : id } };
    onMixChanged();
  }

  function renderMixer() {
    const g = genreOf();
    const mix = state.draft.mix;
    const empty = MIX_PARTS.every((p) => mix[p] === null);
    const chip = (part, id, label) => h('button', { class: 'chip', 'data-variant': id, 'data-missing': state.missing.includes(`${part}:${id}`) ? 'true' : false, 'aria-pressed': String((mix[part] ?? 'none') === id), onclick: () => pickVariant(part, id) }, label);
    return h('section', { id: 'mixer' },
      h('div', { class: 'bar' },
        h('button', { id: 'back', onclick: () => { stopNow(); state.screen = 'genre'; render(); } }, L('← ジャンル', '← Genres')),
        h('strong', {}, `${L(g.name.ja, g.name.en)} · ${manifest.bpm} BPM`)),
      h('div', { class: 'bar' },
        playButton(),
        h('button', { id: 'mix-random', onclick: () => { state.draft = { ...state.draft, mix: randomMix(manifest, Math.random) }; onMixChanged(); } }, L('おまかせ', 'Surprise me'))),
      state.missing.length ? h('p', { id: 'mix-note', class: 'note' }, L('一部の音を読み込めませんでした。別の候補を選んでください', 'Some sounds could not be loaded. Please pick another option')) : '',
      h('progress', { id: 'loop-progress', max: '1', value: '0' }),
      MIX_PARTS.map((part) => h('div', { class: 'part', 'data-mix-part': part },
        h('div', { class: 'part-label' }, L(MIX_LABEL[part].ja, MIX_LABEL[part].en)),
        h('div', { class: 'chips' },
          manifest.parts[part].map((v) => chip(part, v.id, L(v.label.ja, v.label.en))),
          chip(part, 'none', L('なし', 'None'))))),
      renderJacketTitle(),
      renderExport(empty, L('パートを選んで曲を作ろう', 'Pick some parts to make a song')));
  }

  function newMixDraft(genre, m, prev) {
    return {
      genreId: genre.id, mix: defaultMix(m),
      jacket: prev?.jacket ?? recommendedJacket(genre),
      title: prev?.title ?? { mode: 'random', text: generateTitle(genre, getLang(), Math.random) },
    };
  }

  // Opens a genre's editor. Loops genres need their manifest; if it cannot be loaded the step sequencer is used instead.
  async function openGenre(g) {
    const same = state.draft && draftGenreId(state.draft) === g.id;
    manifest = null;
    if (usesLoops(g)) {
      const m = await loadManifest(g.id);
      if (m) {
        manifest = m;
        state.draft = same && state.draft.mix ? { ...state.draft, mix: isValidMix(m, state.draft.mix) ? state.draft.mix : defaultMix(m) } : newMixDraft(g, m, same ? state.draft : null);
      }
    }
    if (!manifest) {
      if (!(same && state.draft.song)) state.draft = newDraft(g);
      prepareGenre(g); // preload samples so the first Play is quicker
    }
    persist();
    state.screen = 'editor';
    state.missing = [];
    render();
    refreshMissing();
  }

  function renderEditor() {
    if (state.draft.mix) return renderMixer();
    const g = genreOf();
    const song = state.draft.song;
    const empty = isEmpty(song);
    const rows = PARTS.map((p) => h('div', { class: 'part' },
      h('div', { class: 'part-label' }, L(p.ja, p.en)),
      h('div', { class: 'cells' }, Array.from({ length: STEPS }, (_, i) => {
        const v = getCell(song, p.id, i);
        const on = v !== null && v !== false;
        return h('button', {
          class: `cell${on ? ' on' : ''}${i % 4 === 0 ? ' beat' : ''}`, 'data-part': p.id, 'data-step': String(i),
          'data-value': on ? (typeof v === 'number' ? String(v) : 'on') : '',
          'aria-label': `${p.en} ${i + 1}`, onclick: () => cycle(p.id, i),
        }, cellLabel(p.id, v));
      }))));
    return h('section', { id: 'editor' },
      h('div', { class: 'bar' },
        h('button', { id: 'back', onclick: () => { stopNow(); state.screen = 'genre'; render(); } }, L('← ジャンル', '← Genres')),
        h('strong', {}, `${L(g.name.ja, g.name.en)} · ${g.bpm} BPM`)),
      h('div', { class: 'bar' },
        playButton(),
        h('button', { id: 'random', onclick: () => { state.draft = { ...state.draft, song: randomizeSong(g, Math.random) }; onSongChanged(); } }, L('おまかせ', 'Surprise me')),
        h('button', { id: 'clear', onclick: () => { state.draft = { ...state.draft, song: { ...createEmptySong(g), progression: song.progression } }; onSongChanged(); } }, L('ぜんぶ消す', 'Clear'))),
      h('div', { class: 'bar progressions' }, g.progressions.map((_, i) => h('button', {
        'data-progression': String(i), 'aria-pressed': String(song.progression === i),
        onclick: () => { state.draft = { ...state.draft, song: { ...song, progression: i } }; onSongChanged(); },
      }, `${L('コード進行', 'Chords')} ${String.fromCharCode(65 + i)}`))),
      rows,
      renderJacketTitle(),
      renderExport(empty));
  }

  function renderJacketTitle() {
    const d = state.draft;
    const canvas = h('canvas', { id: 'jacket-preview', width: '240', height: '240' });
    const paint = () => drawJacket(canvas.getContext('2d'), 240, state.draft.jacket);
    queueMicrotask(paint);
    const pick = (patch) => { state.draft = { ...state.draft, jacket: { ...state.draft.jacket, ...patch } }; persist(); render(); };
    const g = genreOf();
    const setTitle = (patch) => { state.draft = { ...state.draft, title: { ...state.draft.title, ...patch } }; persist(); };
    const titleText = h('p', { id: 'title-text', style: `color:${(TEXT_COLORS[d.jacket.textColor] ?? TEXT_COLORS[0]).fg}` }, d.title.text);
    return h('div', { class: 'jt' },
      h('h3', {}, L('ジャケット', 'Jacket')),
      canvas,
      h('div', { class: 'bar thumbs' }, JACKET_IMAGES.map((j, i) => h('button', {
        'data-jacket-image': String(i), 'aria-pressed': String(d.jacket.image === i), 'aria-label': L(j.alt.ja, j.alt.en), onclick: () => pick({ image: i }),
      }, h('img', { src: j.src, alt: '', width: '56', height: '56', loading: 'lazy' })))),
      h('h3', {}, L('タイトルの色', 'Title color')),
      h('div', { class: 'bar swatches' }, TEXT_COLORS.map((c, i) => h('button', {
        'data-text-color': String(i), 'aria-pressed': String(d.jacket.textColor === i), 'aria-label': c.id,
        style: `background:${c.fg}`, onclick: () => pick({ textColor: i }),
      }))),
      h('h3', {}, L('タイトル', 'Title')),
      h('div', { class: 'bar' },
        h('button', { id: 'title-mode-own', 'aria-pressed': String(d.title.mode === 'own'), onclick: () => { setTitle({ mode: 'own' }); render(); } }, L('自分で付ける', 'Write my own')),
        h('button', { id: 'title-mode-random', 'aria-pressed': String(d.title.mode === 'random'), onclick: () => { setTitle({ mode: 'random', text: generateTitle(g, getLang(), Math.random) }); render(); } }, L('おまかせ', 'Random'))),
      d.title.mode === 'own'
        ? h('input', { id: 'title-input', type: 'text', value: d.title.text, placeholder: L('タイトル', 'Title'), 'aria-label': L('タイトル', 'Title'), oninput: (e) => { const v = clamp20(e.target.value); if (v !== e.target.value) e.target.value = v; setTitle({ text: v }); } })
        : h('div', { class: 'bar' }, titleText, h('button', { id: 'title-reroll', onclick: () => { setTitle({ text: generateTitle(g, getLang(), Math.random) }); render(); } }, L('引き直す', 'Reroll'))));
  }

  function render() {
    const focusId = document.activeElement?.id;
    root.replaceChildren(
      h('header', {}, h('h1', {}, 'LoopMaker'), state.entitlement.member ? h('button', { id: 'manage-btn', onclick: onManage }, L('会員の管理・解約', 'Manage subscription')) : '', h('button', { id: 'lang-toggle', onclick: () => { setLang(getLang() === 'ja' ? 'en' : 'ja'); render(); } }, getLang() === 'ja' ? 'EN' : '日本語')),
      state.screen === 'editor' && state.draft ? renderEditor() : renderGenres(),
      state.prompt ? renderPrompt() : '',
      h('footer', { style: 'text-align:center;padding:20px 8px 28px;font-size:13px' }, h('a', { id: 'credits-link', href: '/credits.html', style: 'color:var(--accent)' }, L('クレジット', 'Credits'))));
    if (focusId === 'title-input') document.getElementById('title-input')?.focus();
    if (state.playing) tick();
  }

  async function refreshEntitlement(retries = 0) {
    for (let i = 0; i <= retries; i++) {
      try {
        const e = await getEntitlement();
        state.entitlement = { member: Boolean(e?.member) };
      } catch { state.entitlement = { member: false }; }
      render();
      if (state.entitlement.member || i === retries) return;
      await new Promise((r) => setTimeout(r, 1500)); // the Stripe webhook can arrive a moment after the redirect
    }
  }

  async function hydrateLoopsDraft(saved) {
    const gid = draftGenreId(saved);
    const g = getGenre(gid);
    const m = await loadManifest(gid);
    if (m) {
      manifest = m;
      state.draft = saved.mix
        ? { ...saved, mix: isValidMix(m, saved.mix) ? saved.mix : defaultMix(m) }
        : newMixDraft(g, m, saved); // an old step-sequencer draft keeps its jacket and title
      persist();
    } else if (saved.song) {
      state.draft = saved; // no manifest: keep working in the step sequencer
      prepareGenre(g);
    } else return; // a mix draft without its manifest cannot be shown
    state.screen = 'editor';
    render();
  }

  function start() {
    billing.consumeLoginRedirect(); // back from the magic-link mail: keep the session, clean the URL
    const saved = loadDraft();
    if (saved) {
      const gid = draftGenreId(saved);
      if (getGenre(gid).engine === 'loops') hydrateLoopsDraft(saved); // needs the manifest: finishes asynchronously
      else if (saved.song) { state.draft = saved; state.screen = 'editor'; prepareGenre(genreOf()); }
    }
    const params = new URLSearchParams(globalThis.location?.search ?? '');
    const back = params.get('checkout');
    if (back) {
      params.delete('checkout');
      const q = params.toString();
      try { globalThis.history.replaceState(null, '', globalThis.location.pathname + (q ? `?${q}` : '')); } catch { /* ignore */ }
    }
    render();
    preloadJackets().then(render); // photos arrive after the first paint; redraw previews when they do
    refreshEntitlement(back === 'success' ? 6 : 0);
  }

  start();
  return { state, render, mixer: () => mixer };
}
