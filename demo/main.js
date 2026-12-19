import { installSoundboard } from './soundboard.js';
// The demo imports straight from source. A consumer would `import 'arcade'`.
import { GAME_NAMES } from '../src/index.js';

const game = document.getElementById('game');
const tabs = document.getElementById('tabs');
const controls = document.getElementById('controls');
const result = document.getElementById('result');
const snippet = document.getElementById('snippet');

function renderSnippet(name) {
  const attrs = name === 'aim' ? ' mode="classic"' : '';
  snippet.textContent = `<script type="module">import 'arcade'</script>\n<arcade-game name="${name}"${attrs}></arcade-game>`;
}

function buildTabs(active) {
  tabs.innerHTML = '';
  for (const name of GAME_NAMES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.setAttribute('aria-selected', String(name === active));
    button.addEventListener('click', () => {
      if (game.getAttribute('name') === name) return;
      const keys = Object.keys(game.paramSchema ?? {});
      game.removeAttribute('name');
      for (const key of keys) game.removeAttribute(key);
      game.setAttribute('name', name);
      buildTabs(name);
      renderSnippet(name);
      result.innerHTML = '<p class="hint">Play a run to see stats here.</p>';
    });
    tabs.appendChild(button);
  }
}

/**
 * The panel is built once from `game-ready`, but a game owns its params and
 * can change them afterwards, and the element reflects that back onto itself.
 * Every row registers a redraw keyed by the attribute it reads, so the
 * observer at the bottom of this file can keep the panel in step.
 */
const panelRows = new Map();

const asBoolean = (value) => value !== 'false' && value !== false;

/** One row per key in the game's param schema, wired straight to attributes on the element. */
function buildControls(schema) {
  controls.innerHTML = '';
  panelRows.clear();
  const entries = Object.entries(schema ?? {});
  if (entries.length === 0) {
    controls.innerHTML = '<p class="hint">This game has no tweakable params.</p>';
    return;
  }

  for (const [key, spec] of entries) {
    // `nick` is the attribute behind the `name` control below, not its own row.
    if (key === 'nick') continue;
    const row = document.createElement('div');
    row.className = 'control';
    const label = document.createElement('label');
    const labelText = document.createElement('span');
    labelText.textContent = spec.label ?? key;
    label.appendChild(labelText);
    row.appendChild(label);

    const currentValue = game.getAttribute(key) ?? spec.default;

    if (spec.type === 'boolean') {
      const wrap = document.createElement('div');
      wrap.className = 'checkbox-row';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = asBoolean(currentValue);
      checkbox.addEventListener('change', () => game.setAttribute(key, String(checkbox.checked)));
      panelRows.set(key, (raw) => {
        checkbox.checked = asBoolean(raw ?? spec.default);
      });
      wrap.appendChild(checkbox);
      row.appendChild(wrap);
    } else if (spec.type === 'select') {
      const select = document.createElement('select');
      for (const option of spec.options ?? []) {
        const opt = document.createElement('option');
        opt.value = String(option);
        opt.textContent = String(option);
        select.appendChild(opt);
      }
      select.value = String(currentValue);
      select.addEventListener('change', () => game.setAttribute(key, select.value));
      panelRows.set(key, (raw) => {
        select.value = String(raw ?? spec.default);
      });
      row.appendChild(select);
    } else if (spec.type === 'string') {
      // `name` is taken by the element itself (it picks the game), so a game
      // that wants a player name reads the `nick` attribute instead.
      const attr = key === 'name' ? 'nick' : key;
      const text = document.createElement('input');
      const readText = (raw) => String(raw ?? (key === 'name' ? '' : spec.default ?? ''));
      text.type = 'text';
      text.value = readText(game.getAttribute(attr));
      text.placeholder = String(spec.default ?? '');
      text.addEventListener('change', () => game.setAttribute(attr, text.value));
      panelRows.set(attr, (raw) => {
        text.value = readText(raw);
      });
      row.appendChild(text);
    } else {
      const valueSpan = document.createElement('span');
      valueSpan.className = 'value';
      valueSpan.textContent = String(currentValue);
      label.appendChild(valueSpan);

      const range = document.createElement('input');
      range.type = 'range';
      range.min = String(spec.min ?? 0);
      range.max = String(spec.max ?? 100);
      range.step = String(spec.step ?? 1);
      range.value = String(currentValue);
      range.addEventListener('input', () => {
        valueSpan.textContent = range.value;
        game.setAttribute(key, range.value);
      });
      panelRows.set(key, (raw) => {
        const value = String(raw ?? spec.default);
        valueSpan.textContent = value;
        range.value = value;
      });
      row.appendChild(range);
    }

    controls.appendChild(row);
  }
}

function renderResult(detail) {
  const { mode, stats, best } = detail;
  // Every game reports its own stats shape, so the rows come from the object
  // itself; a few keys get a friendlier rendering.
  const format = (key, value) => {
    if (value == null) return 'n/a';
    if (key === 'accuracy') return `${Math.round(value * 100)}%`;
    if (key === 'meanInterval') return `${Math.round(value)}ms`;
    if (typeof value === 'number' && !Number.isInteger(value)) return value.toFixed(2);
    return String(value);
  };
  const label = (key) => key.replace(/([A-Z])/g, ' $1').toLowerCase();
  const rows = [['mode', mode], ...Object.entries(stats ?? {}).map(([k, v]) => [label(k), format(k, v)]), ['best', best]];

  const dl = document.createElement('dl');
  for (const [key, value] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = key;
    const dd = document.createElement('dd');
    dd.textContent = String(value);
    dl.appendChild(dt);
    dl.appendChild(dd);
  }
  result.innerHTML = '';
  result.appendChild(dl);
}

game.addEventListener('game-ready', () => buildControls(game.paramSchema));
game.addEventListener('game-result', (e) => renderResult(e.detail));

// The game changes its own params from inside and the element reflects each
// change back onto itself, so mirror those onto the panel. Without this the
// controls keep showing whatever the page started with.
const paramObserver = new MutationObserver((records) => {
  for (const record of records) {
    panelRows.get(record.attributeName)?.(game.getAttribute(record.attributeName));
  }
});
paramObserver.observe(game, { attributes: true });

buildTabs(game.getAttribute('name'));
renderSnippet(game.getAttribute('name'));
installSoundboard(document.querySelector('#soundboard'));
