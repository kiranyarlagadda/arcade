// Sound for Blueprint, synthesised on the fly. No assets, no dependencies.
//
// The look is pencil on paper, so the sounds are all short and dry: a click
// for a shot, a scratch of noise when a figure is drafted onto the sheet, a
// soft thud when something lands on you, two ticks for a kill, and one low
// tone when the sheet is cleared.
//
// Two rules the rest of the game relies on:
//
//   1. Nothing happens until `resume()` is called from a real pointer event.
//      Browsers refuse to start an AudioContext any other way.
//   2. Every method is a no-op when there is no AudioContext at all, which is
//      the case in the test environment. Nothing here ever throws.

const MASTER_GAIN = 0.32;

function contextClass() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext ?? window.webkitAudioContext ?? null;
}

/**
 * @param {{ muted?: boolean }} [options]
 */
export function makeAudio({ muted = false } = {}) {
  const Ctor = contextClass();
  let ctx = null;
  let master = null;
  let noise = null; // one second of white noise, reused by every scratch
  let closed = false;
  let isMuted = Boolean(muted);

  function ensure() {
    if (closed || !Ctor) return null;
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume?.()?.catch?.(() => {});
      return ctx;
    }
    try {
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = isMuted ? 0 : MASTER_GAIN;
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      master = null;
    }
    return ctx;
  }

  function noiseBuffer(c) {
    if (noise) return noise;
    const frames = Math.floor(c.sampleRate * 0.5);
    const buffer = c.createBuffer(1, frames, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;
    noise = buffer;
    return noise;
  }

  /** One enveloped oscillator. Everything tonal is built from this. */
  function tone({ type = 'square', from, to = from, gain = 0.5, attack = 0.002, decay = 0.08, delay = 0 }) {
    const c = ensure();
    if (!c || isMuted) return;
    try {
      const t0 = c.currentTime + delay;
      const osc = c.createOscillator();
      const env = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(from, t0);
      if (to !== from) osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t0 + decay);
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
      osc.connect(env);
      env.connect(master);
      osc.start(t0);
      osc.stop(t0 + attack + decay + 0.02);
    } catch {
      // A context that died under us. Silence is the right failure here.
    }
  }

  /** A burst of filtered noise: the pencil sound. */
  function scratch({ duration = 0.16, gain = 0.25, frequency = 1800, q = 0.7, sweep = 0 }) {
    const c = ensure();
    if (!c || isMuted) return;
    try {
      const t0 = c.currentTime;
      const src = c.createBufferSource();
      src.buffer = noiseBuffer(c);
      src.playbackRate.value = 0.8 + Math.random() * 0.4;
      const filter = c.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(frequency, t0);
      if (sweep) filter.frequency.exponentialRampToValueAtTime(Math.max(60, frequency + sweep), t0 + duration);
      filter.Q.value = q;
      const env = c.createGain();
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      src.connect(filter);
      filter.connect(env);
      env.connect(master);
      src.start(t0);
      src.stop(t0 + duration + 0.02);
    } catch {
      // As above.
    }
  }

  const api = {
    /** True while sound is off. */
    get muted() {
      return isMuted;
    },
    /** True once a context exists, which only a real gesture can do. */
    get started() {
      return ctx !== null;
    },
    /** Call from the first pointerdown. Safe to call on every one after that. */
    resume() {
      ensure();
    },
    setMuted(next) {
      isMuted = Boolean(next);
      if (master) master.gain.value = isMuted ? 0 : MASTER_GAIN;
      return isMuted;
    },
    toggleMute() {
      return api.setMuted(!isMuted);
    },
    /** A shot. The shotgun is lower, longer, and has a body to it. */
    shot(weaponId) {
      if (weaponId === 'shotgun') {
        tone({ type: 'square', from: 260, to: 70, gain: 0.5, decay: 0.11 });
        scratch({ duration: 0.13, gain: 0.3, frequency: 900, sweep: -600 });
      } else {
        tone({ type: 'square', from: 900, to: 320, gain: 0.34, decay: 0.045 });
        scratch({ duration: 0.05, gain: 0.14, frequency: 2600, sweep: -900 });
      }
    },
    /** A figure drafted onto the sheet. */
    draft() {
      scratch({ duration: 0.26, gain: 0.2, frequency: 1200, q: 1.4, sweep: 1600 });
    },
    /** Something hit you. */
    thud() {
      tone({ type: 'sine', from: 150, to: 58, gain: 0.55, decay: 0.16 });
    },
    /** You killed something: two ticks, second one higher. */
    kill() {
      tone({ type: 'triangle', from: 880, gain: 0.3, decay: 0.05 });
      tone({ type: 'triangle', from: 1320, gain: 0.26, decay: 0.06, delay: 0.075 });
    },
    /** The sheet is clear, or a round has ended. */
    waveClear() {
      tone({ type: 'sine', from: 190, to: 95, gain: 0.4, decay: 0.55 });
    },
    /** Tear down. Safe to call twice, which is what dispose needs. */
    close() {
      closed = true;
      const dead = ctx;
      ctx = null;
      master = null;
      noise = null;
      if (!dead) return;
      try {
        dead.close?.()?.catch?.(() => {});
      } catch {
        // Already gone.
      }
    },
  };

  return api;
}
