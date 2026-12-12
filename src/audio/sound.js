import { score } from './cues.js';

// A game owns one instance. No browser resources are created on import or mount.
export function createSound(game, enabled = false, factory = () => new AudioContext()) {
  let context, noise, motor, skid, disposed = false;
  const voices = new Set();

  function unlock() {
    if (!enabled || disposed) return;
    try {
      context ??= factory();
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch { /* Optional API, blocked by some embeds. */ }
  }

  function stop() {
    for (const {source, gain} of voices) {
      gain.disconnect();
      source.stop();
    }
    voices.clear();
    motor = skid = null;
  }

  function voice(type, hz) {
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(context.destination);
    let source, pitch;
    if (type === 'noise') {
      if (!noise) {
        noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
        const data = noise.getChannelData(0);
        let seed = 23;
        for (let i = 0; i < data.length; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          data[i] = seed / 2147483648 - 1;
        }
      }
      source = context.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = .8;
      source.connect(filter).connect(gain);
      pitch = filter.frequency;
    } else {
      source = context.createOscillator();
      source.type = type;
      pitch = source.frequency;
      source.connect(gain);
    }
    pitch.value = hz;
    const item = {source, pitch, gain};
    voices.add(item);
    source.onended = () => {
      voices.delete(item);
      source.disconnect();
      gain.disconnect();
    };
    return item;
  }

  function play(event, value = 1, delayMs = 0) {
    if (!context || disposed || !enabled || context.state === 'closed') return;
    const now = context.currentTime + Math.max(0, delayMs) / 1000;
    for (const n of score(game, event, value)) {
      if (voices.size >= 16) break;
      const {source, pitch, gain} = voice(n.type, n.hz);
      const start = now + n.delay / 1000;
      const end = start + n.ms / 1000;
      pitch.setValueAtTime(n.hz, start);
      pitch.exponentialRampToValueAtTime(n.end, end);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(n.level, start + .005);
      gain.gain.linearRampToValueAtTime(0, end);
      source.start(start);
      source.stop(end);
    }
  }

  function drive(speed, sliding) {
    if (!context || disposed || !enabled || game !== 'drift') return;
    if (!motor) {
      if (voices.size > 14) return;
      motor = voice('triangle', 70);
      skid = voice('noise', 2400);
      motor.source.start();
      skid.source.start();
      motor.gain.gain.setTargetAtTime(.044, context.currentTime, .018);
    }
    motor.pitch.setTargetAtTime(70 + 2 * Math.abs(speed), context.currentTime, .028);
    skid.gain.gain.setTargetAtTime(sliding ? .055 : 0, context.currentTime, .015);
  }

  function setEnabled(on) {
    enabled = !!on;
    if (!enabled) stop();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stop();
    context?.close?.().catch(() => {});
    context = noise = null;
  }
  return { unlock, play, drive, stop, setEnabled, dispose };
}

export function mountSound(element, game, enabled) {
  const sound = createSound(game, enabled);
  element.addEventListener('pointerdown', sound.unlock, true);
  element.addEventListener('keydown', sound.unlock, true);
  return {
    ...sound,
    dispose() {
      element.removeEventListener('pointerdown', sound.unlock, true);
      element.removeEventListener('keydown', sound.unlock, true);
      sound.dispose();
    },
  };
}
