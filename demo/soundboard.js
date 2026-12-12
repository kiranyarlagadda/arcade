import { cues } from '../src/audio/cues.js';
import { createSound } from '../src/audio/sound.js';

export function installSoundboard(panel) {
  const names = { aim: 'Aim Trainer', chess: 'Chess', draughts: 'Draughts', cascade: 'Cascade',
    volley: 'Volley', fold: 'Fold Ferry', apogee: 'Apogee', switchyard: 'Switchyard',
    undertow: 'Undertow', echo: 'Echo Orchard', drift: 'Dusk Drift' };
  let current, timer;
  function silence() {
    clearTimeout(timer);
    current?.dispose();
    current = null;
  }
  function button(text, action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.addEventListener('click', action);
    return b;
  }
  panel.append(button('Stop all previews', silence));
  for (const [id, bank] of Object.entries(cues)) {
    const group = document.createElement('fieldset');
    const label = document.createElement('legend');
    label.textContent = names[id];
    group.append(label);
    function select() {
      silence();
      current = createSound(id, true);
      current.unlock();
    }
    for (const key of Object.keys(bank)) {
      const dynamic = typeof bank[key] === 'function';
      group.append(button(dynamic ? key + ' ×4' : key, () => {
        select();
        for (let i = 0; i < (dynamic ? 4 : 1); i++) current.play(key, i + 1, i * 165);
      }));
    }
    if (id === 'drift') group.append(button('Engine + slide', () => {
      select();
      current.drive(8, false);
      timer = setTimeout(() => {
        current.drive(38, true);
        timer = setTimeout(silence, 700);
      }, 380);
    }));
    panel.append(group);
  }
  panel.addEventListener('toggle', () => { if (!panel.open) silence(); });
  window.addEventListener('pagehide', silence);
  document.addEventListener('visibilitychange', () => { if (document.hidden) silence(); });
}
