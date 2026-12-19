import { it, expect, vi } from 'vitest';
import { mountSound } from '../src/audio/sound.js';
import { score } from '../src/audio/cues.js';
import { bindAudio } from '../src/games/drift/audio.js';

// ---- DRIFT-10. The gate spies on the shared sound module's mountSound,
// and only here: the adapter must forward to one shared instance and never
// build oscillators, gesture listeners or an audio context of its own.
vi.mock('../src/audio/sound.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, mountSound: vi.fn(actual.mountSound) };
});

const mountSoundSpy = vi.mocked(mountSound);

it('drives shared sound once per tick and silences the finish', () => {
  const calls = [];
  const handle = {
    setEnabled: vi.fn((on) => calls.push(['setEnabled', on])),
    drive: vi.fn((speed, sliding) => calls.push(['drive', speed, sliding])),
    // Record only the arguments the adapter really passes, so a bare
    // play('recovery') stays a two-element call instead of gaining an
    // undefined placeholder for the gate value it never sends.
    play: vi.fn((...args) => calls.push(['play', ...args])),
    stop: vi.fn(() => calls.push(['stop'])),
    dispose: vi.fn(() => calls.push(['dispose'])),
  };
  mountSoundSpy.mockImplementationOnce(() => handle);

  // The host element is forwarded untouched; the shared engine's own
  // capture listeners own the unlock.
  const element = {};
  const sound = bindAudio(element, { sound: false });

  expect(mountSoundSpy).toHaveBeenCalledTimes(1);
  expect(mountSoundSpy).toHaveBeenCalledWith(element, 'drift', false);

  // Start disabled, then the player enables sound and races: straight
  // through gate 1 between ticks 144 and 145, a hooked right slide,
  // then a recovery back onto the course.
  const beforeGateOne = { ticks: 144, x: 59.75, y: 0, h: 0, a: 0, v: 50, next: 0, splits: [], recoveries: 0, outcome: 'live' };
  const afterGateOne = { ticks: 145, x: 60.25, y: 0, h: 0, a: 0, v: 50, next: 1, splits: [145], recoveries: 0, outcome: 'live' };
  const afterSlide = { ticks: 146, x: 60.739988059, y: 0.003420818, h: 4, a: 0.4, v: 49, next: 1, splits: [145], recoveries: 0, outcome: 'live' };
  const afterRecovery = { ticks: 147, x: 60, y: 0, h: 0, a: 0, v: 0, next: 1, splits: [145], recoveries: 1, outcome: 'live' };

  sound.setEnabled(true);
  sound.tick(beforeGateOne, afterGateOne, { left: false, right: false, slide: false, recover: false });
  sound.tick(afterGateOne, afterSlide, { left: false, right: true, slide: true, recover: false });
  sound.tick(afterSlide, afterRecovery, { left: false, right: false, slide: false, recover: true });

  expect(calls).toEqual([
    ['setEnabled', true],
    ['drive', 50, false],
    ['play', 'gate', 1],
    ['drive', 49, true],
    ['drive', 0, false],
    ['play', 'recovery'],
  ]);

  // The eighth gate falls at tick 1638: stop first so the engine and
  // skid cease, then the last 80 ms ping rings out. The ordinary gate
  // branch is skipped on that tick, so the finish cue fires exactly once.
  const beforeFinish = { ticks: 1637, x: -239.6, y: 20, h: -180, a: -180, v: 50, next: 7, splits: [145, 325, 545, 748, 991, 1211, 1396], recoveries: 0, outcome: 'live' };
  const finished = { ticks: 1638, x: -240.1, y: 20, h: -180, a: -180, v: 50, next: 8, splits: [145, 325, 545, 748, 991, 1211, 1396, 1638], recoveries: 0, outcome: 'finish' };
  const neutral = { left: false, right: false, slide: false, recover: false };
  const mark = calls.length;
  sound.tick(beforeFinish, finished, neutral);

  expect(calls.slice(mark)).toEqual([
    ['stop'],
    ['play', 'gate', 8],
  ]);
  expect(calls.filter((call) => call[0] === 'play' && call[1] === 'gate' && call[2] === 8)).toHaveLength(1);

  // Frames after the finish arrive with the terminal state untouched:
  // the adapter stays silent instead of stopping or cueing again.
  sound.tick(finished, finished, neutral);
  expect(calls).toHaveLength(mark + 2);

  // One shared instance, disposed exactly once even if asked twice.
  sound.dispose();
  sound.dispose();
  expect(handle.dispose).toHaveBeenCalledTimes(1);

  // The cues the adapter fires resolve to the real shared values.
  const [gateOne] = score('drift', 'gate', 1);
  expect(gateOne.hz).toBe(495);
  expect(gateOne.ms).toBe(80);
  const [gateEight] = score('drift', 'gate', 8);
  expect(gateEight.hz).toBe(880);
  expect(gateEight.ms).toBe(80);
  const [recovery] = score('drift', 'recovery');
  expect(recovery.hz).toBe(160);
  expect(recovery.end).toBe(82);
  expect(recovery.ms).toBe(130);
});