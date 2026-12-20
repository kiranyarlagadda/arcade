/**
 * Echo Orchard view. Builds the scoped light DOM once — HUD with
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

import { ROWS, TEMPOS, calibrate, judge } from './rules.js';

/** The four singing birds, left to right, with their cartridge marks. */
const BIRDS = [
  { key: 'A', name: 'amber circle', color: '#ffb454', shape: 'circle' },
  { key: 'S', name: 'teal triangle', color: '#5eead4', shape: 'triangle' },
  { key: 'D', name: 'rose twin bars', color: '#ff5c7a', shape: 'bars' },
  { key: 'F', name: 'lilac diamond', color: '#b9a1ff', shape: 'diamond' },
];

/** Singing marks repeat above a singing bird for this many ms. */
const SING_MS = 160;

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
  decision: 'Offset',
  paused: 'Paused',
};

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

/** Each pad is a perch. The crest, tail and breast distinguish the voices. */
function padMarkup({key, color, shape, name}) {
  const crest = {
    A: 'M49 28Q32 8 56 21Q47 2 66 22',
    S: 'M37 34L37 5L64 24',
    D: 'M42 29L33 10L52 21L57 8L64 25',
    F: 'M34 37Q22 9 49 23Q32 1 66 22',
  }[key];
  const bird = `
    <path fill="currentColor" d="${crest}M41 63L7 76L19 60L9 58L38 49"/>
    <path stroke="#ffb454" stroke-width="3" d="M51 69v11m12-11v11"/>
    <path fill="currentColor" d="M23 57Q30 15 59 19Q82 19 82 45Q84 75 59 75Q36 75 23 57"/>
    <path fill="#04050a" opacity=".84" d="M44 67Q46 44 67 44L82 46Q84 72 60 75Q51 75 44 67"/>
    <g transform="translate(51 47)">${shapeMarkup(shape,color)}</g>
    <path fill="#ffb454" d="M81 35L96 41L81 46"/>
    <circle cx="67" cy="33" r="8" fill="#eef1f8"/><circle cx="69" cy="33" r="5"/><circle cx="70" cy="31" r="1.5" fill="white"/>
    <g class="echo-wing"><path fill="#121729" opacity=".78" d="M54 45Q32 33 13 63Q41 70 54 45"/>
      <path fill="none" stroke="currentColor" stroke-width="2" d="M24 59l12-7m-3 8 9-7"/></g>`;
  return `<button type="button" class="echo-pad" data-pad="${key}" style="color:${color}" aria-label="Pad ${key}, ${name}">
    <span class="echo-bird" data-bird="${key}" aria-hidden="true">
      <span class="echo-song">${shapeSvg({shape,color})}${key}</span>
      <svg viewBox="0 0 112 95">
        <path fill="#778299" d="M0 76Q54 82 112 76V80Q53 88 0 79"/>
        <path fill="#5eead4" d="M90 79Q93 64 107 65Q105 76 90 79M19 81Q26 92 38 89Q32 81 19 81"/>
        ${key === 'D' ? `<g transform="translate(0 32) scale(.59)">${bird}</g><g transform="translate(112 32) scale(-.59 .59)">${bird}</g>`
          : `<g transform="${key === 'F' ? 'translate(112 0) scale(-1 1)' : 'translate(2 0)'}">${bird}</g>`}
      </svg>
    </span>
    <span class="echo-key">${shapeSvg({shape,color})}${key}</span>
  </button>`;
}

const CSS = `
.echo-root{position:relative;container-type:inline-size;display:grid;grid-template-rows:18% 27% 55%;width:100%;height:100%;padding:4px 6px;background:#04050a;color:#eef1f8;font:14px/1.1 ui-monospace,Menlo,monospace}
.echo-root,.echo-root *{box-sizing:border-box}
.echo-root [hidden]{display:none!important}
.echo-hud,.echo-hud-line,.echo-apples,.echo-menu,.echo-middle,.echo-practice,.echo-key,.echo-song,.echo-flashes{display:flex;align-items:center;gap:5px}
.echo-hud{display:grid;grid-template-columns:1fr auto;align-content:center;gap:3px;font-size:clamp(14px,2.6cqw,21px);letter-spacing:-.04em}
.echo-hud-line{grid-column:1/-1;justify-content:space-between}
.echo-phase-label,.echo-score{color:#ffb454}
.echo-apples{padding-top:2px}
.echo-apple{position:relative;border:1px solid #ffb454;border-radius:45% 45% 55% 55%;width:.84em;height:.8em}
.echo-apple:before{content:"";position:absolute;left:45%;top:-4px;width:5px;height:3px;background:#5eead4;border-radius:100% 0}
.echo-apple[data-filled=true]{background:#ff5c7a;border-color:#ff5c7a}
.echo-apple[data-gold=true]:after{content:"";position:absolute;inset:22%;border-radius:50%;background:#ffdc70;box-shadow:0 0 6px #ffb454}
.echo-middle{justify-content:space-between;gap:6px;font-size:clamp(14px,2.4cqw,19px)}
.echo-practice,.echo-flashes{flex:1;justify-content:center;height:90%}
.echo-emblem{height:100%;max-width:100%}
.echo-practice-stamps:before{content:"";position:absolute;top:-4px;left:50%;width:16%;height:10%;border-radius:100% 0;background:#5eead4}
.echo-practice-stamps{position:relative;display:grid;grid-template-columns:repeat(3,1fr);border:2px solid #ffb454;border-radius:45% 45% 55% 55%;height:95%;aspect-ratio:1;padding:3%;align-content:center}
.echo-practice-stamps svg{width:100%}
.echo-route{font:14px/1.1 system-ui;max-width:16em}
.echo-btn,.echo-pad{appearance:none;min-height:44px;min-width:44px;background:#111626;border:1px solid #38425a;color:inherit;border-radius:10px;cursor:pointer;font:inherit}
.echo-btn{padding:0 clamp(4px,1.6cqw,22px);height:clamp(44px,8cqw,62px)}
.echo-btn[data-action=play],.echo-btn[data-action=again],.echo-btn[data-action=use]{color:#04050a;background:#ffb454;font-weight:bold}
.echo-btn[aria-pressed=true]{color:#5eead4}
.echo-btn[aria-pressed=false]{text-decoration:line-through}
.echo-btn:disabled{opacity:.55}
.echo-root button:focus-visible{outline:2px solid #eef1f8;outline-offset:-3px}
.echo-root button:enabled:hover{border-color:#eef1f8}
.echo-strips{flex:1;display:grid;gap:2px;height:94%;max-height:100px;grid-template-rows:2fr 3fr}
.echo-strip,.echo-pads{display:grid;grid-template-columns:repeat(8,1fr);gap:2px}
.echo-cell{display:grid;align-content:center;text-align:center;line-height:1;background:#101421;border-radius:5px;box-shadow:inset 0 0 0 1px #293146}
.echo-cell-sub{font-size:clamp(11px,2cqw,16px)}
.echo-cell[data-current=true],.echo-flash[data-lit=true]{box-shadow:inset 0 0 0 2px #eef1f8;background:#25314b}
.echo-cell[data-kind=miss],.echo-cell[data-kind=wrong]{color:#ff5c7a}
.echo-cell[data-kind=good]{color:#5eead4}
.echo-cell[data-kind=perfect]{color:#ffb454}
.echo-cell[data-rest=true] .echo-cell-mark{position:relative}
.echo-cell[data-rest=true] .echo-cell-mark:before{content:"";position:absolute;inset:10% 20%;background:#5eead466;border-radius:100% 0;animation:echo-leaf .4s forwards}
.echo-flash{display:inline-block;border:2px solid #5eead4;border-radius:50%;width:1.3em;height:1.3em}
.echo-flash[data-lit=true]{border-color:#ffb454;box-shadow:0 0 6px #ffb454;background:#eef1f8}
.echo-turn:not([hidden])~.echo-flash{background:transparent}
.echo-status{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
.echo-stats{display:flex;gap:2px 6px;flex-wrap:wrap;justify-content:center;letter-spacing:-.05em}
.echo-pads{grid-template-columns:repeat(4,1fr);gap:clamp(4px,1cqw,12px)}
.echo-pad{touch-action:none;position:relative;display:grid;grid-template-rows:74% 26%;padding:0;opacity:1;cursor:default;background:radial-gradient(ellipse at 50% 65%,color-mix(in srgb,currentColor 15%,#04050a),#0b0f1c 80%)}
.echo-pad:enabled{cursor:pointer;border-color:color-mix(in srgb,currentColor 50%,#04050a)}
.echo-pad:enabled:active,.echo-pad:has([data-singing=true]){box-shadow:inset 0 0 0 2px currentColor}
.echo-bird{display:grid;grid-template-rows:23% 77%;height:100%}
.echo-bird>svg{height:100%;width:100%}
.echo-key,.echo-song{justify-content:center;font-weight:bold;font-size:clamp(14px,3cqw,28px)}
.echo-key{border-top:1px solid #ffffff20;background:#04050a66;border-radius:0 0 9px 9px}
.echo-key svg,.echo-song svg{width:1.2em;height:1.2em}
.echo-song{visibility:hidden}
.echo-bird[data-singing=true] .echo-song{visibility:visible;animation:echo-pop .16s}
.echo-bird[data-singing=true] .echo-wing{transform-origin:52px 46px;animation:echo-flap .16s}
@keyframes echo-pop{from{transform:scale(.7)}}
@keyframes echo-flap{50%{transform:rotate(55deg)}}
@keyframes echo-leaf{to{transform:translateY(2px) scaleY(.25)}}
@media(prefers-reduced-motion:reduce){.echo-root *,.echo-root *:before{animation:none!important}}
.echo-root[data-reduced-motion=true] *,.echo-root[data-reduced-motion=true] *:before{animation:none!important}
`;

export function createView(container, onAction) {
  const root = document.createElement('div');
  root.className = 'echo-root';
  // The preference can flip while this mount stands, so the attribute
  // rides the live query instead of a single mount-time reading.
  const motionQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  const syncReducedMotion = () => {
    if (motionQuery?.matches === true) root.setAttribute('data-reduced-motion', 'true');
    else root.removeAttribute('data-reduced-motion');
  };
  syncReducedMotion();
  motionQuery?.addEventListener('change', syncReducedMotion);
  container.append(root);

  root.innerHTML = [
    '<style></style>',
    '<div class="echo-hud">',
    '  <div class="echo-hud-line">',
    '    <span class="echo-score"><strong>Score</strong> 0 / 4800</span>',
    '    <span class="echo-round"><strong>Round</strong> 1 / 8</span>',
    '    <span class="echo-phase-label" aria-hidden="true"></span>',
    '  </div>',
    '  <span class="echo-apples" role="img">' + '<span class="echo-apple"></span>'.repeat(8) + '</span>',
    '  <span class="echo-hint"></span>',
    '  <span class="echo-extras-wrap" hidden>Extras <span class="echo-extras"></span></span>',
    '  <span class="echo-decision" hidden></span>',
    '</div>',
    '<div class="echo-middle">',
    '  <div class="echo-stats" hidden>',
    '    <span>Perfect <span class="echo-stat" data-stat="perfect">0</span></span>',
    '    <span>Good <span class="echo-stat" data-stat="good">0</span></span>',
    '    <span>Wrong <span class="echo-stat" data-stat="wrong">0</span></span>',
    '    <span>Missed <span class="echo-stat" data-stat="missed">0</span></span>',
    '    <span>Extras <span class="echo-stat" data-stat="extras">0</span></span>',
    '  </div>',
    '  <span class="echo-route" hidden>Recalibrate after changing audio</span>',
    '  <div class="echo-flashes" hidden aria-hidden="true"><span class="echo-turn"></span>',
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
    '    <span class="echo-practice-stamps" role="img" aria-label="Practice"></span>',
    '  </div>',
    '  <span class="echo-status" role="status" aria-live="polite"></span>',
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

  const $ = selector => root.querySelector(selector);
  const $$ = selector => [...root.querySelectorAll(selector)];
  const actions = Object.fromEntries($$('.echo-btn').map(btn => [btn.dataset.action, btn]));
  const pads = $$('.echo-pad');
  const birds = $$('.echo-bird');
  const apples = $$('.echo-apple');
  const expected = $$('.echo-strip-expected .echo-cell');
  const actual = $$('.echo-strip-actual .echo-cell');
  const statsLine = $('.echo-stats');
  const stamps = $('.echo-practice-stamps');
  const status = $('.echo-status');
  const onClick = event => {
    const btn = event.target.closest?.('[data-action]');
    if (btn && root.contains(btn)) onAction(btn.dataset.action);
  };
  root.addEventListener('click', onClick);

  function paint(cell, mark, current, kind = '', sub = '') {
    cell.firstElementChild.textContent = mark;
    cell.lastElementChild.textContent = sub;
    cell.dataset.kind = kind;
    cell.dataset.current = String(current);
    cell.dataset.rest = String(current && mark === '–');
  }

  // The clock still advances every frame. Repaint only at visible edges
  // so idle intervals between notes don't churn all sixteen cells.
  let previous;
  function render(model) {
    // A flip between paints must not leave the attribute stale at the
    // next sung note even when no change event ever arrives.
    syncReducedMotion();
    const { phase, round = 0, elapsed = 0, stats, practice = [], paused } = model;
    const { P, perfect, good } = TEMPOS[model.mode];
    const row = ROWS[round];
    const idle = phase === 'idle';
    const result = phase === 'results';
    const decision = phase === 'decision';
    const sampling = phase === 'calibrating';
    const review = phase === 'review';
    const call = phase === 'call';
    const ready = phase === 'ready' || phase === 'count';
    const pulse = Math.floor(elapsed / P);
    const sung = call && elapsed % P < SING_MS ? row[pulse - 2] : null;
    const beat = sampling ? Math.floor(elapsed / 600) : pulse;
    const paintKey = [phase, paused, round, beat, sung, model.sound, model.attempts,
      model.records, model.practice, model.times, stats.missed];
    if (previous && paintKey.every((value, i) => previous[i] === value)) return;
    previous = paintKey;
    const label = PHASE_LABELS[paused ? 'paused' : phase];
    $('.echo-phase-label').textContent = label;
    $('.echo-score').textContent = 'Score ' + stats.score + ' / 4800';
    $('.echo-round').textContent = 'Round ' + Math.min(round + 1, 8) + ' / 8';
    $('.echo-apples').setAttribute('aria-label', stats.apples + ' of 8 apples');
    apples.forEach((apple, i) => {
      apple.dataset.filled = String(!!model.records?.[i]?.clean);
      apple.dataset.gold = String(!!model.records?.[i]?.gold);
    });
    $('.echo-extras-wrap').hidden = !review;
    statsLine.hidden = !result;
    for (const stat of statsLine.querySelectorAll('.echo-stat')) {
      stat.textContent = String(stats[stat.dataset.stat]);
    }
    const hint = $('.echo-hint');
    hint.textContent = result ? (stats.crown ? '♛ Crown · ' : '') + stats.apples + '/8 apples'
      : idle ? 'Try a bird' : sampling ? 'Tap each flash' : call ? 'Remember' : phase === 'answer' ? 'Tap it back' : '';
    hint.hidden = !hint.textContent;
    const padsDisabled = paused || !PAD_LIVE.has(phase);
    // Disabling a focused pad would drop subsequent key events outside the game.
    if (padsDisabled && pads.includes(root.getRootNode().activeElement)) {
      container.focus({ preventScroll: true });
    }
    birds.forEach((bird, i) => {
      bird.dataset.singing = String(bird.dataset.bird === sung);
      pads[i].disabled = padsDisabled;
    });

    $('.echo-strips').hidden = !(call || phase === 'answer' || review);
    const judgment = phase === 'answer' || review
      ? judge(row, model.attempts, P, perfect, good, model.offset) : null;
    if (review) $('.echo-extras').textContent = String(judgment.extras);
    for (let i = 0; i < 8; i++) {
      const show = review || (call && i <= pulse - 2);
      paint(expected[i], show ? (row[i] === '.' ? '–' : row[i]) : '', call && i === pulse - 2);
      const slot = judgment?.slots[i];
      const miss = review && row[i] !== '.';
      const mark = slot ? slot[0] : review ? (miss ? '✕' : '–') : '';
      const grade = slot ? slot[2] : miss ? 'miss' : '';
      const error = review && slot ? (slot[1] >= 0 ? '+' : '') + slot[1] : '';
      paint(actual[i], mark, phase === 'answer' && i === pulse - 12, review ? grade : '', error);
    }
    $('.echo-flashes').hidden = !sampling && !ready;
    $('.echo-turn').hidden = !ready;
    $('.echo-turn').textContent = phase === 'ready' ? 'Your turn' : 'Get ready';
    $$('.echo-flash').forEach((flash, i) => {
      flash.hidden = ready && i > 1;
      flash.dataset.lit = String(i === (ready ? pulse % 2 : Math.floor(elapsed / 600) - 2));
    });
    $('.echo-practice').hidden = !idle;
    if (idle) {
      stamps.hidden = !practice.length;
      $('.echo-emblem').toggleAttribute('hidden', !stamps.hidden);
      stamps.innerHTML = practice.map(key => shapeSvg(BIRDS.find(b => b.key === key))).join('');
      stamps.setAttribute('aria-label', 'Practice marks: ' + practice.join(', '));
    }
    const { candidate, count } = decision ? calibrate(model.times) : {};
    const correction = $('.echo-decision');
    correction.hidden = !decision;
    if (decision) correction.textContent = candidate == null ? count + '/6 samples'
      : 'Correction ' + (candidate >= 0 ? '+' : '') + candidate + ' ms';
    $('.echo-route').hidden = !decision;
    actions.play.hidden = actions.calibrate.hidden = !idle;
    actions.retry.hidden = actions.reset.hidden = actions.use.hidden = !decision;
    actions.use.disabled = candidate == null;
    actions.again.hidden = !result;
    actions.sound.hidden = result || decision;
    actions.sound.setAttribute('aria-pressed', String(model.sound !== false));
    const announcement = decision ? correction.textContent : label;
    if (status.textContent !== announcement) status.textContent = announcement;
  }

  return {
    render,
    dispose() {
      root.removeEventListener('click', onClick);
      motionQuery?.removeEventListener('change', syncReducedMotion);
      root.remove();
    },
  };
}
