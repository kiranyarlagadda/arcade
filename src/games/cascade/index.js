import { createClock } from './clock.js';
import { bindInput } from './input.js';
import { layout, scene, draw } from './render.js';
import { createEffects } from './effects.js';
import { initial, step, normalize, span } from './rules.js';

/** The registry entry: title, blurb, tags and the params schema. */
export const meta = Object.freeze({
  name: 'cascade',
  title: 'Cascade',
  blurb: 'I bridge gaps with glazed shards and crack the seams to set off chain reactions.',
  tags: Object.freeze(['puzzle']),
  params: Object.freeze({
    pace: Object.freeze({
      type: 'select',
      label: 'Pace',
      options: Object.freeze(['kiln', 'slow']),
      default: 'kiln',
    }),
    seed: Object.freeze({
      type: 'number',
      label: 'Seed',
      min: 1,
      max: 9999,
      step: 1,
      default: 1,
    }),
    sound: Object.freeze({
      type: 'boolean',
      label: 'Sound',
      default: false,
    }),
  }),
});

// The opening hint, and the pad faces the controls carry.
const HINT_TEXT = 'Drop here to crack the shelf';
const PAD_FACES = Object.freeze({
  left: '←',
  turn: '⟳',
  right: '→',
  down: '↓',
  slam: 'Slam',
  pause: 'Pause',
});
const PAD_NAMES = Object.freeze(['left', 'turn', 'right', 'down', 'slam', 'pause']);

/** One scoped element with its class already on. */
function el(tag, className) {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

/**
 * Build one mounted game. The host receives the keys and the events; the
 * container receives the owned DOM. Everything the mount owns is created
 * here and torn down by dispose.
 * @param {{ container: Element, params?: object, element?: Element }} options
 * @returns {{
 *   resize: () => void,
 *   pause: () => void,
 *   resume: () => void,
 *   restart: () => void,
 *   setParams: (patch: object) => void,
 *   dispose: () => void,
 * }}
 */
export function create({ container, params = {}, element } = {}) {
  const host = element ?? container;

  // The mount state: the normalised params, the live run, the snapshot one
  // tick behind it, the mount phase, the two pause flags, the hint, the
  // batch counts riding through the spawn, and the disposal guard.
  let current = normalize(params);
  let run = initial(current);
  let before = null;
  let phase = 'idle';
  let hostPaused = false;
  let manualPaused = false;
  let hintLive = true;
  let batches = [];
  let disposed = false;

  // The owned DOM, built once: canvas, HUD rows, batch line, hint, the
  // start control, the pads and the polite live region.
  const root = el('div', 'cascade-mount');
  const canvas = document.createElement('canvas');
  canvas.className = 'cascade-board';
  canvas.setAttribute('aria-hidden', 'true');

  const hud = el('div', 'cascade-hud');
  const hudRows = {};
  for (const label of ['SCORE', 'BEST', 'LEVEL', 'SEAMS', 'CHAIN']) {
    hudRows[label] = el('div', 'cascade-hud-row');
    hud.appendChild(hudRows[label]);
  }

  const batchLine = el('div', 'cascade-batch');
  batchLine.hidden = true;
  const hint = el('p', 'cascade-hint');
  hint.textContent = HINT_TEXT;

  const controls = el('div', 'cascade-controls');
  const startButton = el('button', 'cascade-start');
  startButton.type = 'button';
  startButton.textContent = 'Start';
  controls.appendChild(startButton);
  const padRow = el('div', 'cascade-pads');
  const pads = {};
  for (const name of PAD_NAMES) {
    const pad = el('button', `cascade-pad cascade-pad-${name}`);
    pad.type = 'button';
    pad.textContent = PAD_FACES[name];
    pad.setAttribute('aria-label', name);
    pad.style.touchAction = 'none';
    pads[name] = pad;
    padRow.appendChild(pad);
  }
  controls.appendChild(padRow);

  const live = el('div', 'cascade-live');
  live.setAttribute('aria-live', 'polite');

  root.append(canvas, hud, batchLine, hint, controls, live);
  container.appendChild(root);

  const style = el('style','');
  style.textContent = `
    .cascade-mount{position:absolute;inset:0;overflow:hidden;background:#04050a;color:#eef1f8;font:bold 13px monospace}
    .cascade-mount button{min-height:44px;min-width:44px;border:1px solid #536583;border-radius:7px;background:#161b27;color:inherit;font:bold 12px monospace;padding:0;cursor:pointer}
    .cascade-mount button:active,.cascade-mount .cascade-start{background:#ffd479;color:#161b27}
    .cascade-mount button:focus-visible{outline:2px solid #5eead4;outline-offset:1px}
    .cascade-controls,.cascade-batch,.cascade-hint{position:absolute;width:144px;text-align:center}
    .cascade-pads{display:grid;grid-template-columns:repeat(3,44px);gap:6px}
    .cascade-pads[hidden]{display:none}
    .cascade-start{width:100%}
    .cascade-hint,.cascade-batch{margin:0;padding:4px;box-sizing:border-box;background:#10141ff5;color:#ffd479;pointer-events:none;overflow-wrap:anywhere;text-wrap:balance;border-radius:6px}
    .cascade-hud,.cascade-live{position:absolute;clip-path:inset(100%);width:1px;height:1px;overflow:hidden}
  `;
  root.append(style);
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;

  // The reduced-motion query, read fresh on every paint.
  const motion = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  const effects = createEffects(host, params);
  const clock = createClock(tick, paint);
  const { pause: pausePad, ...gamePads } = pads;
  const input = bindInput(host, gamePads, {
    running: () => phase === 'running' && run.phase === 'fall',
  });
  let best = effects.readBest(current.pace, current.seed);
  let box;

  function emit(type, detail) {
    host.dispatchEvent(new CustomEvent(type, {detail, bubbles:true, composed:true}));
  }

  function paint(fraction = 0) {
    if (disposed || !box) return;
    draw(ctx, scene(before, {...run, best}), box, fraction, !!motion?.matches);
  }

  function resize() {
    if (disposed) return;
    box = layout(container.clientWidth, container.clientHeight, window.devicePixelRatio);
    canvas.width = box.backingWidth;
    canvas.height = box.backingHeight;
    canvas.style.width = box.width + 'px';
    canvas.style.height = box.height + 'px';
    const x = box.pads?.x ?? Math.min(box.width - 150, box.previews.x);
    const y = box.pads?.y ?? box.height - 112;
    controls.style.left = x + 'px';
    controls.style.top = y + 'px';
    const left = box.pads ? box.board.x + box.board.width + 8 : x;
    const width = box.pads ? Math.min(144, x - left - 8) : 144;
    for (const label of [hint, batchLine]) {
      label.style.width = width + 'px';
      label.style.left = left + 'px';
      label.style.top = box.pads ? '50%' : y - 60 + 'px';
      label.style.transform = box.pads ? 'translateY(-50%)' : '';
      label.style.fontSize = width < 90 ? '11px' : '13px';
    }
    paint();
  }

  function sync() {
    const values = [run.score,best,run.level,run.seams,'x'+Math.max(1,run.wave)];
    Object.keys(hudRows).forEach((key,i) => {
      const value = key + ' ' + values[i];
      if (hudRows[key].textContent !== value) hudRows[key].textContent = value;
    });
    hint.hidden = !hintLive || phase !== 'running';
    batchLine.hidden = !batches.length;
    if (batches.length) batchLine.textContent = batches.join(' + ') + ' cells · ×' + batches.length;
  }

  function transition(next) {
    if (disposed) return;
    const changed = phase !== next;
    phase = next;
    input.clear();
    clock.stop();
    if (next === 'running') clock.start();
    else if (next !== 'results') effects.stop();
    startButton.hidden = next === 'running' || next === 'paused';
    startButton.textContent = next === 'results' ? 'Retry' : 'Start';
    padRow.hidden = !startButton.hidden;
    pausePad.textContent = manualPaused ? 'Go' : 'Pause';
    pausePad.setAttribute('aria-label', manualPaused ? 'Resume' : 'Pause');
    sync();
    paint();
    if (changed) emit('game-state',{state:next});
  }

  function reset(start) {
    if (disposed) return;
    manualPaused = false;
    before = null;
    run = initial(current);
    best = effects.readBest(current.pace, current.seed);
    hintLive = true;
    batches = [];
    live.textContent = '';
    transition(start ? hostPaused ? 'paused' : 'running' : 'idle');
    if (start) host.focus({preventScroll:true});
  }

  function tick() {
    if (disposed || phase !== 'running') return;
    const old = run;
    run = step(old,input.drain());
    if (old.board !== run.board) before = old;
    if (old.pieces !== run.pieces) {
      input.clear();
      batches = [];
      hintLive = false;
    } else if (old.active && run.active &&
      (run.active.x !== old.active.x || run.active.rotation !== old.active.rotation)) hintLive = false;
    if (run.seams > old.seams) {
      batches.push(old.marked.reduce((n,y) => n + span(y)[1] - span(y)[0] + 1,0));
      live.textContent = batches.join(' + ') + ' cells · ×' + batches.length;
    }
    // The reducer advances its random seed. Records belong to the initial seed.
    const result = effects.observe(old, run.phase === 'over' ? {...run,seed:current.seed} : run);
    if (!result) {
      if (old.score !== run.score || old.active?.x !== run.active?.x ||
          old.active?.rotation !== run.active?.rotation || old.wave !== run.wave ||
          old.pieces !== run.pieces) sync();
      return;
    }
    best = result.best;
    transition('results');
    live.textContent = 'Score ' + run.score + '. Best ' + best;
    const {score,seams,pieces,maxChain,level} = run;
    emit('game-result',{name:meta.name,mode:current.pace,best,
      stats:{score,seams,pieces,maxChain,level,seed:current.seed}});
  }

  function reconcile() {
    if (phase !== 'paused' && phase !== 'running') return;
    const next = manualPaused || hostPaused ? 'paused' : 'running';
    if (phase !== next) transition(next);
  }
  function toggle() {
    if (phase !== 'paused' && phase !== 'running') return;
    manualPaused = !manualPaused;
    reconcile();
    if (!manualPaused) host.focus({preventScroll:true});
  }
  function start() { reset(true); }
  // A stopped clock cannot drain start or resume commands.
  function key(e) {
    if (e.repeat || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (e.code === 'KeyP') toggle();
    else if (['Enter','NumpadEnter'].includes(e.code) && !e.target.closest('button')) {
      if (phase === 'idle' || phase === 'results') start();
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  host.addEventListener('keydown',key,true);
  startButton.addEventListener('click',start);
  pausePad.addEventListener('click',toggle);
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  observer?.observe(container);
  resize();
  transition('idle');
  emit('game-state',{state:'idle'});
  return {
    resize, restart:start,
    pause() { hostPaused = true; reconcile(); },
    resume() { hostPaused = false; reconcile(); },
    setParams(patch) {
      if (disposed) return;
      if ('sound' in patch) effects.setEnabled(patch.sound);
      const next = normalize({...current,...patch});
      if (next.seed === current.seed && next.pace === current.pace) return;
      current = next;
      reset(false);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      host.removeEventListener('keydown',key,true);
      startButton.removeEventListener('click',start);
      pausePad.removeEventListener('click',toggle);
      input.dispose();
      clock.dispose();
      effects.dispose();
      root.remove();
    },
  };
}
