/**
 * Echo Orchard orchard view. Builds the scoped light DOM once — HUD with
 * score, round, phase, apples and live counts, two aligned eight-cell
 * seed-pocket strips, four labelled SVG birds, the idle forked-twig
 * emblem, calibration flashes, a polite status region and the native pad buttons —
 * then paints each snapshot the host hands over. Reveals, singing marks
 * and flashes all derive from the elapsed milliseconds on the model; the
 * view keeps no clock of its own. Reduced motion removes transforms and
 * animations while every timestamp stays identical. No storage, network
 * or game rules live here; the pure helpers from rules.js do the math.
 *
 * The render model is a RunSnapshot from rules.js plus:
 * - `elapsed`: integer milliseconds since the round origin, rounded by
 *   the caller (the host owns the only performance.now origin);
 * - optional `sound`: the Sound toggle state, defaulting to on;
 * - optional `practice`: keys stamped into the idle practice apple;
 * - optional `paused`: host pause rides the same channel as the
 *   'paused' phase and freezes the scene while pads stay blocked.
 *
 * @module games/echo/view
 */

import { ROWS, TEMPOS, calibrate, judge, summarize } from './rules.js';

/** The four singing birds, left to right, with their cartridge marks. */
const BIRDS = [
  { key: 'A', name: 'amber circle', color: '#ffb454', shape: 'circle' },
  { key: 'S', name: 'teal triangle', color: '#5eead4', shape: 'triangle' },
  { key: 'D', name: 'rose twin bars', color: '#ff5c7a', shape: 'bars' },
  { key: 'F', name: 'lilac diamond', color: '#b9a1ff', shape: 'diamond' },
];

/** Singing marks repeat above a singing bird for this many ms. */
const SING_MS = 160;

/** One run is scored out of this many points. */
const MAX_SCORE = 4800;

/** Calibration flashes land at 1200 + 600i ms for i in 0…7. */
const FLASH_FIRST = 1200;
const FLASH_STEP = 600;

/** Phases in which the pads accept practice or answer taps. */
const PAD_LIVE = new Set(['idle', 'ready', 'answer', 'calibrating']);

/** Short visible phase label for the HUD. */
const PHASE_LABELS = {
  idle: 'Idle',
  count: 'Count in',
  call: 'Listen',
  ready: 'Ready',
  answer: 'Echo',
  review: 'Review',
  results: 'Results',
  calibrating: 'Calibrate',
  paused: 'Paused',
};

/** Frozen fallback when a model carries no stats yet. */
const ZERO_STATS = Object.freeze({
  perfect: 0, good: 0, wrong: 0, missed: 0, extras: 0, score: 0, apples: 0, crown: false,
});

/**
 * Cartridge shape markup inside a 24×24 viewBox.
 *
 * @param {string} shape One of circle, triangle, bars or diamond.
 * @param {string} color Fill color hex.
 * @returns {string} SVG child markup.
 */
function shapeMarkup(shape, color) {
  switch (shape) {
    case 'circle':
      return '<circle cx="12" cy="12" r="8" fill="' + color + '"></circle>';
    case 'triangle':
      return '<path d="M12 4 L20 19 L4 19 Z" fill="' + color + '"></path>';
    case 'bars':
      return (
        '<rect x="6.5" y="5" width="4" height="14" rx="1.5" fill="' + color + '"></rect>' +
        '<rect x="13.5" y="5" width="4" height="14" rx="1.5" fill="' + color + '"></rect>'
      );
    case 'diamond':
      return '<path d="M12 3 L21 12 L12 21 L3 12 Z" fill="' + color + '"></path>';
    default:
      return '';
  }
}

/**
 * A small inline SVG carrying one cartridge shape.
 *
 * @param {{shape:string,color:string}} bird A BIRDS entry.
 * @param {string} [className] Extra class for the svg element.
 * @returns {string} SVG markup.
 */
function shapeSvg(bird, className) {
  const cls = className ? ' class="' + className + '"' : '';
  return '<svg' + cls + ' viewBox="0 0 24 24" aria-hidden="true">' + shapeMarkup(bird.shape, bird.color) + '</svg>';
}

/**
 * One seed-pocket cell of a strip.
 *
 * @param {number} i Zero-based pocket index.
 * @returns {string} Cell markup.
 */
function cellMarkup(i) {
  return (
    '<div class="echo-cell" data-index="' + i + '" data-kind="empty" data-current="false">' +
    '<span class="echo-cell-mark"></span><span class="echo-cell-sub"></span></div>'
  );
}

/**
 * One labelled bird with its singing mark, body shape and letter.
 *
 * @param {{key:string,name:string,color:string,shape:string}} bird A BIRDS entry.
 * @returns {string} Bird markup.
 */
function birdMarkup(bird) {
  return (
    '<div class="echo-bird" data-bird="' + bird.key + '" data-singing="false" role="img" aria-label="Bird ' + bird.key + ', ' + bird.name + '">' +
    '<span class="echo-bird-sing" aria-hidden="true">' + shapeSvg(bird) + '<b>' + bird.key + '</b></span>' +
    shapeSvg(bird, 'echo-bird-shape') +
    '<span class="echo-bird-letter" aria-hidden="true">' + bird.key + '</span>' +
    '</div>'
  );
}

/**
 * One pad button. Native, focusable and carrying its data-pad letter so
 * the input adapter can delegate taps; touch-action stays none.
 *
 * @param {{key:string,color:string,shape:string}} bird A BIRDS entry.
 * @returns {string} Pad markup.
 */
function padMarkup(bird) {
  return (
    '<button type="button" class="echo-pad" data-pad="' + bird.key + '" aria-label="Pad ' + bird.key + '">' +
    shapeSvg(bird) +
    '<span aria-hidden="true">' + bird.key + '</span></button>'
  );
}

/**
 * Scoped stylesheet. Every selector is prefixed so nothing leaks into the
 * host page; the 18/27/55 bands reserve the host's 3∶2 box and the small
 * width keeps two HUD lines with 14 px labels and 44 px targets.
 */
const CSS = [
  '.echo-root{position:relative;display:flex;flex-direction:column;gap:6px;box-sizing:border-box;width:100%;height:100%;min-height:0;overflow:hidden;padding:8px;background:#04050a;color:#eef1f8;font:14px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}',
  '.echo-root *,.echo-root *::before,.echo-root *::after{box-sizing:border-box;}',
  '.echo-root [hidden]{display:none !important;}',
  '.echo-hud{flex:0 1 18%;min-height:0;overflow:hidden;display:flex;flex-direction:column;justify-content:center;gap:2px;}',
  '.echo-hud-line{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;}',
  '.echo-hud-line strong{font-weight:600;}',
  '.echo-apples{display:inline-flex;align-items:center;gap:3px;}',
  '.echo-apple{position:relative;width:11px;height:11px;border:1.5px solid #ffb454;border-radius:50%;}',
  '.echo-apple::after{content:"";position:absolute;top:-3px;left:4px;width:1.5px;height:3px;background:#ffb454;}',
  '.echo-apple[data-filled="true"]{background:#ffb454;}',
  '.echo-phase-label{opacity:0.85;}',
  '.echo-middle{flex:0 1 27%;min-height:0;overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;gap:4px;}',
  '.echo-strips{display:flex;flex-direction:column;gap:3px;}',
  '.echo-strip{display:grid;grid-template-columns:repeat(8,1fr);gap:3px;}',
  '.echo-cell{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:22px;border:1px solid rgba(238,241,248,0.3);border-radius:5px;}',
  '.echo-cell[data-current="true"]{border-color:#eef1f8;box-shadow:inset 0 0 0 1px #eef1f8;}',
  '.echo-cell-mark{font-size:14px;line-height:1.1;}',
  '.echo-cell-sub{font-size:11px;line-height:1.1;opacity:0.7;}',
  '.echo-cell[data-kind="wrong"] .echo-cell-mark,.echo-cell[data-kind="miss"] .echo-cell-mark{color:#ff5c7a;}',
  '.echo-cell[data-kind="perfect"] .echo-cell-mark{color:#ffb454;}',
  '.echo-cell[data-kind="good"] .echo-cell-mark{color:#5eead4;}',
  '.echo-flashes{display:grid;grid-template-columns:repeat(8,1fr);gap:3px;}',
  '.echo-flash{height:7px;border-radius:4px;border:1px solid rgba(238,241,248,0.3);}',
  '.echo-flash[data-lit="true"]{background:#eef1f8;border-color:#eef1f8;}',
  '.echo-birds{display:flex;justify-content:space-around;align-items:flex-end;gap:4px;}',
  '.echo-bird{display:flex;flex-direction:column;align-items:center;gap:1px;}',
  '.echo-bird-shape{width:26px;height:26px;display:block;}',
  '.echo-bird-letter{font-size:12px;line-height:1;}',
  '.echo-bird-sing{height:14px;display:flex;align-items:center;justify-content:center;gap:2px;visibility:hidden;}',
  '.echo-bird[data-singing="true"] .echo-bird-sing{visibility:visible;animation:echo-sing 160ms ease-out;}',
  '.echo-bird-sing svg{width:12px;height:12px;display:block;}',
  '.echo-bird-sing b{font-size:11px;}',
  '@keyframes echo-sing{from{transform:scale(0.7);}to{transform:scale(1);}}',
  '.echo-feedback{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;min-height:18px;}',
  '.echo-status{flex:1 1 auto;}',
  '.echo-extras-wrap{display:inline-flex;align-items:center;gap:4px;}',
  '.echo-extras{font-weight:600;}',
  '.echo-decision{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;}',
  '.echo-results{display:flex;flex-wrap:wrap;gap:2px 10px;}',
  '.echo-menu{display:flex;flex-wrap:wrap;align-items:center;gap:6px;}',
  '.echo-btn{min-height:44px;min-width:44px;padding:4px 10px;border:1px solid rgba(238,241,248,0.35);border-radius:8px;background:rgba(238,241,248,0.07);color:#eef1f8;font:inherit;font-size:14px;cursor:pointer;}',
  '.echo-btn:focus-visible{outline:2px solid #eef1f8;outline-offset:2px;}',
  '.echo-btn[aria-pressed="false"]{opacity:0.55;}',
  '.echo-pads{flex:0 1 55%;min-height:0;display:grid;grid-template-columns:repeat(4,1fr);gap:6px;}',
  '.echo-pad{touch-action:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:44px;border:1px solid rgba(238,241,248,0.35);border-radius:10px;background:rgba(238,241,248,0.06);color:#eef1f8;font:inherit;font-size:16px;cursor:pointer;}',
  '.echo-pad:focus-visible{outline:2px solid #eef1f8;outline-offset:2px;}',
  '.echo-pad:disabled{opacity:0.45;cursor:default;}',
  '.echo-pad svg{width:26px;height:22px;display:block;}',
  '.echo-practice{display:flex;align-items:center;gap:10px;}',
  '.echo-emblem{width:40px;height:40px;}',
  '.echo-practice-stamps{display:inline-flex;gap:4px;}',
  '.echo-practice-stamps svg{width:14px;height:14px;display:block;}',
  '@media (prefers-reduced-motion:reduce){.echo-root *,.echo-root *::before,.echo-root *::after{animation:none !important;transition:none !important;}.echo-bird-sing{transform:none !important;}}',
  '.echo-root[data-reduced-motion="true"] *,.echo-root[data-reduced-motion="true"] *::before,.echo-root[data-reduced-motion="true"] *::after{animation:none !important;transition:none !important;}',
  '.echo-root[data-reduced-motion="true"] .echo-bird-sing{transform:none !important;}',
].join('\n');

/**
 * Compose the polite status sentence for one phase.
 *
 * @param {string} phase Effective phase name.
 * @param {string} row Current call row.
 * @param {?{slots:Array,extras:number}} judgment Judge result, if any.
 * @param {object} stats Run stats.
 * @returns {string} Status text.
 */
function statusText(phase, row, judgment, stats) {
  switch (phase) {
    case 'idle':
      return 'Idle. Press Play to begin, or Calibrate.';
    case 'count':
      return 'Count in — wake the branch.';
    case 'call':
      return 'Listen to the call.';
    case 'ready':
      return 'Ready — your turn.';
    case 'answer':
      return 'Echo it back.';
    case 'review': {
      if (!judgment) return 'Review.';
      const summary = summarize(row, judgment);
      return 'Review — ' + summary.score + ' points, ' + summary.wrong + ' wrong, ' +
        summary.missed + ' missed, ' + summary.extras + ' extra.';
    }
    case 'results':
      return 'Run complete — ' + stats.score + ' points, ' + stats.apples + ' apples.';
    case 'calibrating':
      return 'Calibrating — tap any pad with each flash.';
    default:
      return '';
  }
}

/**
 * Build the Echo Orchard view inside `container`.
 *
 * The DOM is created once and every later render only updates text and
 * data attributes, so pad and bird nodes stay stable across renders.
 * Menu buttons fire `onAction` with their action name from one delegated
 * click listener; pad taps reach the host through the data-pad buttons
 * rendered here. `dispose` removes the listener and the whole node, and
 * is safe to call twice.
 *
 * @param {Element} container Host element the view mounts into.
 * @param {(action: string) => void} onAction Menu action sink.
 * @returns {{render: (model: object) => void, dispose: () => void}}
 */
export function createView(container, onAction) {
  const root = document.createElement('div');
  root.className = 'echo-root';
  const reduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
  if (reduced) root.setAttribute('data-reduced-motion', 'true');
  container.append(root);

  root.innerHTML = [
    '<style></style>',
    '<div class="echo-hud">',
    '  <div class="echo-hud-line">',
    '    <span class="echo-score"><strong>Score</strong> 0 / 4800</span>',
    '    <span class="echo-round"><strong>Round</strong> 1 / 8</span>',
    '    <span class="echo-phase-label" aria-hidden="true"></span>',
    '    <span class="echo-apples" role="img" aria-label="0 of 8 apples"></span>',
    '  </div>',
    '  <div class="echo-hud-line echo-stats" hidden>',
    '    <span>Perfect <span class="echo-stat" data-stat="perfect">0</span></span>',
    '    <span>Good <span class="echo-stat" data-stat="good">0</span></span>',
    '    <span>Wrong <span class="echo-stat" data-stat="wrong">0</span></span>',
    '    <span>Missed <span class="echo-stat" data-stat="missed">0</span></span>',
    '    <span>Extras <span class="echo-stat" data-stat="extras">0</span></span>',
    '  </div>',
    '</div>',
    '<div class="echo-middle">',
    '  <div class="echo-flashes" hidden aria-hidden="true">',
    ...Array.from({ length: 8 }, (_, i) => '<span class="echo-flash" data-flash="' + i + '"></span>'),
    '  </div>',
    '  <div class="echo-strips" hidden>',
    '    <div class="echo-strip echo-strip-expected" role="group" aria-label="Call pattern">',
    ...Array.from({ length: 8 }, (_, i) => cellMarkup(i)),
    '    </div>',
    '    <div class="echo-strip echo-strip-actual" role="group" aria-label="Your echo">',
    ...Array.from({ length: 8 }, (_, i) => cellMarkup(i)),
    '    </div>',
    '  </div>',
    '  <div class="echo-practice" hidden>',
    '    <svg class="echo-emblem" viewBox="0 0 32 32" role="img" aria-label="Forked twig with two facing birds and a hollow apple">',
    '      <path d="M16 27 C16 24.5 16 21.5 16 19 M16 19 C13 19 9.5 18 6 16.2 M16 19 C19 19 22.5 18 26 16.2" fill="none" stroke="#eef1f8" stroke-width="1.6" stroke-linecap="round"></path>',
    '      <path d="M10 12 C8.8 10.4 7.6 9.4 6 9.4 C3.8 9.4 2 10.6 2 12 C2 13.4 3.8 14.6 6 14.6 C7.6 14.6 8.8 13.6 10 12 Z" fill="#ffb454"></path>',
    '      <path d="M22 12 C23.2 10.4 24.4 9.4 26 9.4 C28.2 9.4 30 10.6 30 12 C30 13.4 28.2 14.6 26 14.6 C24.4 14.6 23.2 13.6 22 12 Z" fill="#5eead4"></path>',
    '      <circle cx="16" cy="12" r="5" fill="none" stroke="#ffb454" stroke-width="1.5"></circle>',
    '      <path d="M12.88 10.2 A3.6 3.6 0 0 1 19.12 10.2 M13.92 10.8 A2.4 2.4 0 0 1 18.08 10.8 M14.96 11.4 A1.2 1.2 0 0 1 17.04 11.4" fill="none" stroke="#eef1f8" stroke-width="1" stroke-linecap="round"></path>',
    '    </svg>',
    '    <span class="echo-practice-stamps" role="img" aria-label="No practice marks yet"></span>',
    '  </div>',
    '  <div class="echo-birds">',
    ...BIRDS.map(birdMarkup),
    '  </div>',
    '  <div class="echo-feedback">',
    '    <span class="echo-status" role="status" aria-live="polite"></span>',
    '    <span class="echo-extras-wrap" hidden>Extras <span class="echo-extras">0</span></span>',
    '    <span class="echo-decision" hidden></span>',
    '  </div>',
    '  <div class="echo-results" hidden></div>',
    '  <div class="echo-menu">',
    '    <button type="button" class="echo-btn" data-action="play">Play</button>',
    '    <button type="button" class="echo-btn" data-action="calibrate">Calibrate</button>',
    '    <button type="button" class="echo-btn" data-action="sound" aria-pressed="true">Sound</button>',
    '    <button type="button" class="echo-btn" data-action="retry">Retry</button>',
    '    <button type="button" class="echo-btn" data-action="use">Use</button>',
    '    <button type="button" class="echo-btn" data-action="reset">Reset</button>',
    '    <button type="button" class="echo-btn" data-action="again">Play again</button>',
    '  </div>',
    '</div>',
    '<div class="echo-pads">',
    ...BIRDS.map(padMarkup),
    '</div>',
  ].join('\n');

  root.querySelector('style').textContent = CSS;

  const $ = (selector) => root.querySelector(selector);
  const $$ = (selector) => [...root.querySelectorAll(selector)];

  // The apples are decorative glyphs; the wrapper carries the count.
  const applesEl = $('.echo-apples');
  applesEl.innerHTML = '<span class="echo-apple" aria-hidden="true"></span>'.repeat(8);

  const statusEl = $('.echo-status');
  const phaseLabelEl = $('.echo-phase-label');
  const scoreEl = $('.echo-score');
  const roundEl = $('.echo-round');
  const statsLineEl = $('.echo-stats');
  const flashesEl = $('.echo-flashes');
  const flashEls = $$('.echo-flash');
  const stripsEl = $('.echo-strips');
  const expectedCells = $$('.echo-strip-expected .echo-cell');
  const actualCells = $$('.echo-strip-actual .echo-cell');
  const birdEls = $$('.echo-bird');
  const practiceEl = $('.echo-practice');
  const stampsEl = $('.echo-practice-stamps');
  const extrasWrapEl = $('.echo-extras-wrap');
  const extrasEl = $('.echo-extras');
  const decisionEl = $('.echo-decision');
  const resultsEl = $('.echo-results');
  const padEls = $$('button.echo-pad');
  const actionButtons = {
    play: $('[data-action="play"]'),
    calibrate: $('[data-action="calibrate"]'),
    retry: $('[data-action="retry"]'),
    use: $('[data-action="use"]'),
    reset: $('[data-action="reset"]'),
    sound: $('[data-action="sound"]'),
    again: $('[data-action="again"]'),
  };

  const onClick = (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const button = target.closest('button[data-action]');
    if (!button || !root.contains(button)) return;
    onAction(button.dataset.action);
  };
  root.addEventListener('click', onClick);

  let disposed = false;

  /**
   * Paint one cell of a strip.
   *
   * @param {Element} cell Cell element.
   * @param {string} mark Main mark text.
   * @param {string} sub Secondary text (signed error at review).
   * @param {string} kind Visual kind for styling.
   * @param {boolean} current Whether this pocket is the current beat.
   */
  const paintCell = (cell, mark, sub, kind, current) => {
    cell.querySelector('.echo-cell-mark').textContent = mark;
    cell.querySelector('.echo-cell-sub').textContent = sub;
    cell.dataset.kind = kind;
    cell.dataset.current = String(current);
  };

  /**
   * Signed millisecond label, e.g. -140 or +55.
   *
   * @param {number} ms Signed milliseconds.
   * @returns {string} Label text.
   */
  const signed = (ms) => (ms < 0 ? '-' + Math.abs(ms) : '+' + ms);

  /**
   * Render one snapshot into the built DOM.
   *
   * @param {object} model RunSnapshot plus elapsed (and optional sound,
   *   practice and paused fields).
   */
  const render = (model) => {
    if (disposed || !model) return;
    const phase = model.phase || 'idle';

    // Pause freezes the whole scene; only the announcement and the pad
    // block change, and Sound plus the host Resume stay usable.
    if (phase === 'paused' || model.paused === true) {
      statusEl.textContent = 'Paused.';
      phaseLabelEl.textContent = PHASE_LABELS.paused;
      for (const pad of padEls) pad.disabled = true;
      return;
    }

    const tempo = TEMPOS[model.mode] || TEMPOS.grove;
    const row = typeof model.round === 'number' && ROWS[model.round] ? ROWS[model.round] : '';
    const elapsed = Number.isFinite(model.elapsed) ? Math.round(model.elapsed) : 0;
    const attempts = Array.isArray(model.attempts) ? model.attempts : [];
    const stats = model.stats || ZERO_STATS;

    // HUD.
    scoreEl.textContent = 'Score ' + stats.score + ' / ' + MAX_SCORE;
    roundEl.textContent = 'Round ' + Math.min((model.round || 0) + 1, ROWS.length) + ' / ' + ROWS.length;
    phaseLabelEl.textContent = PHASE_LABELS[phase] || '';
    const apples = stats.apples || 0;
    applesEl.setAttribute('aria-label', apples + ' of ' + ROWS.length + ' apples');
    [...applesEl.children].forEach((apple, i) => {
      apple.dataset.filled = String(i < apples);
    });
    const showStats = phase !== 'idle' && phase !== 'calibrating';
    statsLineEl.hidden = !showStats;
    if (showStats) {
      for (const stat of statsLineEl.querySelectorAll('.echo-stat')) {
        stat.textContent = String(stats[stat.dataset.stat] || 0);
      }
    }

    // Pads: live for practice, handover and answer taps only.
    const padsLive = PAD_LIVE.has(phase);
    for (const pad of padEls) pad.disabled = !padsLive;

    // Singing marks derive from elapsed against each note onset.
    const singing = new Set();
    if (phase === 'call' && row.length === 8) {
      for (let i = 0; i < 8; i += 1) {
        if (row[i] === '.') continue;
        const onset = (2 + i) * tempo.P;
        if (elapsed >= onset && elapsed < onset + SING_MS) singing.add(row[i]);
      }
    }
    for (const bird of birdEls) {
      bird.dataset.singing = String(singing.has(bird.dataset.bird));
    }

    // Strips: reveals grow with elapsed during the call, handover and
    // answer clear the expected strip, review compares both.
    stripsEl.hidden = phase === 'idle';
    const judgment =
      (phase === 'answer' || phase === 'review') && row.length === 8
        ? judge(row, attempts, tempo.P, tempo.perfect, tempo.good, model.offset || 0)
        : null;
    let currentExpected = -1;
    let currentActual = -1;
    if (phase === 'call') currentExpected = Math.floor(elapsed / tempo.P) - 2;
    if (phase === 'answer') currentActual = Math.floor(elapsed / tempo.P) - 12;

    for (let i = 0; i < 8; i += 1) {
      let mark = '';
      if (phase === 'call' && row.length === 8 && elapsed >= (2 + i) * tempo.P) {
        mark = row[i] === '.' ? '–' : row[i];
      } else if (phase === 'review' && row.length === 8) {
        mark = row[i] === '.' ? '–' : row[i];
      }
      paintCell(expectedCells[i], mark, '', 'empty', i === currentExpected);

      let actualMark = '';
      let actualSub = '';
      let actualKind = 'empty';
      if (judgment) {
        const slot = judgment.slots[i];
        if (slot) {
          actualMark = slot[0];
          if (phase === 'review') {
            actualKind = slot[2];
            actualSub = signed(slot[1]);
          }
        } else if (phase === 'review' && row.length === 8) {
          if (row[i] === '.') {
            actualMark = '–';
          } else {
            actualMark = '✕';
            actualKind = 'miss';
          }
        }
      }
      paintCell(actualCells[i], actualMark, actualSub, actualKind, i === currentActual);
    }

    // Calibration flashes.
    const calibrating = phase === 'calibrating';
    flashesEl.hidden = !calibrating;
    if (calibrating) {
      flashEls.forEach((flash, i) => {
        const start = FLASH_FIRST + FLASH_STEP * i;
        flash.dataset.lit = String(elapsed >= start && elapsed < start + FLASH_STEP);
      });
    }

    // Idle practice row: the forked-twig emblem and stamped breast marks.
    const practice = Array.isArray(model.practice) ? model.practice : [];
    practiceEl.hidden = phase !== 'idle';
    if (phase === 'idle') {
      stampsEl.innerHTML = practice
        .map((key) => {
          const bird = BIRDS.find((entry) => entry.key === key);
          return bird ? shapeSvg(bird) : '';
        })
        .join('');
      stampsEl.setAttribute(
        'aria-label',
        practice.length ? 'Practice marks: ' + practice.join(', ') : 'No practice marks yet',
      );
    }

    // Feedback band: status, extras counter and the calibration decision.
    statusEl.textContent = statusText(phase, row, judgment, stats);
    const showExtras = phase === 'review';
    extrasWrapEl.hidden = !showExtras;
    if (showExtras && judgment) extrasEl.textContent = String(judgment.extras);

    let candidate = null;
    let sampleCount = 0;
    if (calibrating) {
      const result = calibrate(Array.isArray(model.times) ? model.times : []);
      sampleCount = result.count;
      candidate = result.candidate;
    }
    decisionEl.hidden = !calibrating;
    if (calibrating) {
      decisionEl.textContent = candidate === null
        ? 'Tap any pad with each flash — ' + sampleCount + ' of 6 samples'
        : 'Correction ' + signed(candidate) + ' ms';
    }

    // Complete results.
    resultsEl.hidden = phase !== 'results';
    if (phase === 'results') {
      resultsEl.innerHTML =
        '<span><strong>Score</strong> ' + stats.score + ' / ' + MAX_SCORE + '</span>' +
        '<span><strong>Apples</strong> ' + apples + ' / ' + ROWS.length + '</span>' +
        (stats.crown ? '<span><strong>Crown won!</strong></span>' : '') +
        '<span>Perfect ' + stats.perfect + '</span>' +
        '<span>Good ' + stats.good + '</span>' +
        '<span>Wrong ' + stats.wrong + '</span>' +
        '<span>Missed ' + stats.missed + '</span>' +
        '<span>Extras ' + stats.extras + '</span>';
    }

    // Menu visibility.
    actionButtons.play.hidden = phase !== 'idle';
    actionButtons.calibrate.hidden = phase !== 'idle';
    actionButtons.again.hidden = phase !== 'results';
    actionButtons.sound.hidden = false;
    actionButtons.sound.setAttribute('aria-pressed', String(model.sound !== false));
    // Retry and Reset must survive an insufficient session so the player
    // can still restart or save zero at the cutoff; only Use waits on a
    // valid candidate.
    actionButtons.retry.hidden = !calibrating;
    actionButtons.use.hidden = !calibrating || candidate === null;
    actionButtons.reset.hidden = !calibrating;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    root.removeEventListener('click', onClick);
    root.remove();
  };

  return { render, dispose };
}