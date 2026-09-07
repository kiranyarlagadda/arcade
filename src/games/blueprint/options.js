// localStorage for the blueprint shooter, wrapped so a locked-down embed
// forgets rather than throws.

const PREFIX = 'arcade:blueprint:';

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage unavailable or full. The run still plays, it just is not remembered.
  }
}

export function loadOptions() {
  return readJSON('options', {});
}

export function saveOptions(options) {
  writeJSON('options', options);
}

/** { [difficulty]: { score, wave } } */
export function loadBest() {
  return readJSON('best', {});
}

export function saveBest(best) {
  writeJSON('best', best);
}
