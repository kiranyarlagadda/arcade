import { expect, it, vi } from 'vitest';
import { cues, score } from '../src/audio/cues.js';
import { createSound } from '../src/audio/sound.js';

it('keeps the cartridge pitch and timing fixtures', () => {
  expect(score('cascade','fracture',13)[0].hz).toBe(880);
  expect(score('cascade','fracture',80)[0].hz).toBe(1320);
  expect(score('drift','gate',8)[0].hz).toBe(880);
  expect([... 'ASDF'].map(k => score('echo',k)[0].hz)).toEqual([330,440,554,660]);
  expect(score('volley','spend')[0]).toMatchObject({hz:880,end:440,ms:155});
  expect(score('fold','fold')[0].type).toBe('noise');
  expect(score('apogee','delivery')[0].hz).toBe(990);
  expect(score('switchyard','B')[0].hz).toBe(554);
  expect(score('undertow','bank').map(n=>n.hz)).toEqual([330,415,494]);
});

it('has finite, bounded envelopes and no prototype lookups', () => {
  expect(score('constructor','name')).toEqual([]);
  expect(score('aim','constructor')).toEqual([]);
  for (const [id,bank] of Object.entries(cues)) {
    for (const event of Object.keys(bank)) {
      const notes = score(id,event);
      expect(notes.length).toBeGreaterThan(0);
      for (const n of notes) {
        expect(n.delay + n.ms).toBeLessThan(600);
        expect(n.ms).toBeGreaterThan(5);
        expect(n.level).toBeLessThanOrEqual(.12);
        expect(Math.min(n.hz,n.end)).toBeGreaterThan(0);
      }
    }
  }
});

it('is silent before opting in and tolerates blocked audio', () => {
  const factory = vi.fn(() => { throw new Error('denied'); });
  const s = createSound('aim',false,factory);
  s.unlock();
  s.play('ready');
  expect(factory).not.toHaveBeenCalled();
  s.setEnabled(true);
  s.unlock();
  s.play('hit');
  s.dispose();
  s.dispose();
  s.unlock();
  expect(factory).toHaveBeenCalledTimes(1);
});

it('bounds concurrent voices, cancels delayed notes and releases the context once', () => {
  const stop = vi.fn();
  const param = {setValueAtTime:vi.fn(),linearRampToValueAtTime:vi.fn(),exponentialRampToValueAtTime:vi.fn()};
  const ctx = {
    currentTime: 0, close: vi.fn(async () => {}),
    createGain: () => ({gain:param, connect(){},disconnect(){}}),
    createOscillator: () => ({frequency:param,connect(){},start(){},stop}),
  };
  const s = createSound('echo',true,()=>ctx);
  s.unlock();
  for(let i=0;i<40;i++) s.play('A',1,100);
  expect(stop).toHaveBeenCalledTimes(16);
  s.setEnabled(false);
  s.play('S');
  expect(stop).toHaveBeenCalledTimes(32);
  s.dispose();
  s.dispose();
  expect(ctx.close).toHaveBeenCalledTimes(1);
});
