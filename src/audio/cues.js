// Frequencies in Hz, offsets and durations in milliseconds. A cue is a small score.
const note = (hz, ms, level = .07, delay = 0, end = hz, type = 'sine') =>
  ({ hz, ms, level, delay, end, type });
const run = (notes, gap = 76, ms = 135) =>
  notes.map((hz, i) => note(hz, ms, .068, gap * i));
const knock = hz => [note(hz, 65, .09, 0, hz * .46, 'triangle'), note(2100, 24, .045, 0, 900, 'noise')];
const bird = hz => [note(hz, 155, .12)];
const bell = hz => [note(hz, 120), note(hz * 2, 60, .016)];

export const cues = {
  aim: {
    ready: run([440, 880], 54, 95), hit: [note(1200, 58, .055, 0, 1650), note(780, 32, .04)],
    miss: [note(190, 72, .05, 0, 89, 'triangle')], finish: run([659, 784, 988, 1318]),
  },
  chess: {
    move: knock(370), capture: [...knock(260), note(560, 70, .055, 40, 200, 'triangle')],
    win: run([392,494,587,784]), loss: run([392,311,196]), draw: run([330,392,330]),
  },
  draughts: {
    move: knock(550), capture: [...knock(660), note(880, 55, .06, 65, 410, 'triangle')],
    crown: run([523,784,1047], 48), win: run([440,554,659,880]), loss: run([330,277,165]), draw: run([370,440,370]),
  },
  cascade: {
    lock: [note(220, 55, .05)],
    fracture: wave => [note(Math.min(1320, 440 * 2 ** ((wave - 1) / 12)), 140, .05)],
    over: run([440,330,220], 90),
  },
  volley: {
    left: [note(330, 72)], right: [note(440, 72)], bank: run([660,880], 62, 99),
    spend: [note(880, 155, .07, 0, 440)], point: [note(220, 165)],
  },
  fold: {
    fold: [note(900, 60, .1, 0, 3800, 'noise')], stamp: knock(240),
    dock: run([440,660], 105, 210), blocked: [note(175, 70, .04, 0, 135)],
  },
  apogee: {
    release: [note(330,80)], pickup: [note(660,80)], delivery: [note(990,80)], fail: [note(165,80)],
  },
  switchyard: {
    click: [note(195,35,.08,0,82,'triangle')], A: bell(440), B: bell(554), C: bell(659),
    wrong: run([247,185], 68), jam: [note(165,155,.065,0,140,'triangle')],
  },
  undertow: {
    pulse: [note(110,125,.06)], pearl: [note(330,120)], fan: [note(440,120)],
    eel: [note(660,120)], crown: [note(880,120)], loss: run([330,165], 145, 220),
    bank: run([330,415,494], 100, 280),
  },
  echo: {
    A: bird(330), S: bird(440), D: bird(554), F: bird(660), tick: [note(900,20,.022)],
    clean: run([660,880,1109], 60, 105),
  },
  drift: {
    gate: count => [note(440 + 55 * count, 80)],
    recovery: [note(160,130,.055,0,82,'triangle')],
  },
};

export function score(game, event, value = 1) {
  if (!Object.hasOwn(cues, game) || !Object.hasOwn(cues[game], event)) return [];
  const cue = cues[game][event];
  return typeof cue === 'function' ? cue(Number.isFinite(value) ? Math.max(1, value) : 1) : cue;
}
