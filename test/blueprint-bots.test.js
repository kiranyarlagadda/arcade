// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  makeBot, updateBots, reconcileBots, desiredBotCount, damageBot, nearestCombatant,
  farthestSpawn, botSeeds, restoreBots, botToActor,
  MIN_COMBATANTS, RESPAWN_SECONDS, ENGAGE_RANGE, BOT_ID_BASE,
} from '../src/games/blueprint/bots.js';
import { packState, unpackState } from '../src/games/blueprint/net/codec.js';

/** A repeatable rng: walks a fixed list of values and wraps. */
function seededRng(values = [0.5]) {
  let i = 0;
  return () => {
    const v = values[i % values.length];
    i++;
    return v;
  };
}

const LEVEL = { boxes: [], half: 200 };
const SPAWNS = [
  { x: -60, y: 0, z: 0 }, { x: 60, y: 0, z: 0 },
  { x: 0, y: 0, z: -60 }, { x: 0, y: 0, z: 60 },
];
const WAYPOINTS = [
  { x: 0, y: 0, z: 30 }, { x: 30, y: 0, z: 0 },
  { x: 0, y: 0, z: -30 }, { x: -30, y: 0, z: 0 },
];

function ctx(over = {}) {
  return { level: LEVEL, spawns: SPAWNS, waypoints: WAYPOINTS, combatants: [], rng: seededRng([0.5]), ...over };
}

/** Run the sim, collecting every event. */
function run(bots, context, seconds, dt = 1 / 60) {
  const events = [];
  for (let t = 0; t < seconds; t += dt) events.push(...updateBots(bots, context, dt));
  return events;
}

function ready(bot) {
  // Skip the draft-in animation so a test does not have to wait 0.8 s for it.
  bot.enemy.state = 'hunt';
  bot.enemy.t = 0;
  return bot;
}

describe('bots: the fill rule', () => {
  it('wants four combatants and no more', () => {
    expect(desiredBotCount(0)).toBe(MIN_COMBATANTS);
    expect(desiredBotCount(3)).toBe(1);
    expect(desiredBotCount(4)).toBe(0);
    expect(desiredBotCount(9)).toBe(0);
  });

  it('adds one bot per call until the room is full of bodies', () => {
    const bots = [];
    const c = ctx();
    const added = [];
    for (let i = 0; i < 6; i++) added.push(reconcileBots(bots, 1, c));
    expect(bots).toHaveLength(3);
    expect(added.slice(0, 3).map((e) => e.kind)).toEqual(['bot-added', 'bot-added', 'bot-added']);
    expect(added.slice(3)).toEqual([null, null, null]);
    expect(bots.map((b) => b.id)).toEqual([BOT_ID_BASE, BOT_ID_BASE + 1, BOT_ID_BASE + 2]);
  });

  it('stands bots down one at a time as humans arrive', () => {
    const bots = [];
    const c = ctx();
    while (reconcileBots(bots, 0, c)) { /* fill to four */ }
    expect(bots).toHaveLength(4);

    const removed = [];
    for (let humans = 1; humans <= 4; humans++) {
      const event = reconcileBots(bots, humans, c);
      removed.push([humans, bots.length, event?.kind ?? null]);
    }
    expect(removed).toEqual([
      [1, 3, 'bot-removed'],
      [2, 2, 'bot-removed'],
      [3, 1, 'bot-removed'],
      [4, 0, 'bot-removed'],
    ]);
    expect(reconcileBots(bots, 4, c)).toBe(null);
  });

  it('reuses a freed slot rather than climbing the id space', () => {
    const bots = [];
    const c = ctx();
    while (reconcileBots(bots, 0, c)) { /* fill */ }
    reconcileBots(bots, 1, c); // drops the newest, slot 3
    const added = reconcileBots(bots, 0, c);
    expect(added.id).toBe(BOT_ID_BASE + 3);
  });

  it('spawns a new bot as far from everyone as the map allows', () => {
    const combatants = [{ id: 1, x: -60, y: 0, z: 0 }, { id: 2, x: 0, y: 0, z: -60 }];
    const spot = farthestSpawn(SPAWNS, combatants);
    expect([spot.x, spot.z]).toEqual([60, 0]);
  });

  it('ignores the dead when picking a spawn', () => {
    const combatants = [{ id: 1, x: 60, y: 0, z: 0, dead: true }];
    expect(farthestSpawn(SPAWNS, combatants)).toEqual({ x: -60, y: 0, z: 0 });
  });
});

describe('bots: target selection', () => {
  it('picks the nearest combatant, human or bot', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    const combatants = [
      { id: 1, x: 0, y: 0, z: 25 },
      { id: 2, x: 0, y: 0, z: 8 },
      { id: BOT_ID_BASE + 1, x: 0, y: 0, z: -14 },
      { id: BOT_ID_BASE, x: 0, y: 0, z: 0 }, // itself
    ];
    const near = nearestCombatant(bot, combatants);
    expect(near.target.id).toBe(2);
    expect(near.dist).toBeCloseTo(8, 6);
  });

  it('never targets itself or a corpse', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    expect(nearestCombatant(bot, [{ id: BOT_ID_BASE, x: 0, y: 0, z: 0 }])).toBe(null);
    expect(nearestCombatant(bot, [{ id: 3, x: 0, y: 0, z: 2, dead: true }])).toBe(null);
  });

  it('fights a bot as readily as a human', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    const other = { id: BOT_ID_BASE + 1, x: 0, y: 0, z: 12 };
    const c = ctx({ combatants: [other, { id: BOT_ID_BASE, x: 0, y: 0, z: 0 }] });
    updateBots([bot], c, 1 / 60);
    expect(bot.roaming).toBe(false);
    expect(bot.targetId).toBe(BOT_ID_BASE + 1);
  });

  it('closes on a distant target and then shoots at it', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng([0.5]) }));
    const target = { id: 1, x: 0, y: 0, z: 22 };
    const c = ctx({ combatants: [target] });
    const events = run([bot], c, 5);
    expect(bot.enemy.z).toBeGreaterThan(2); // it walked toward the target
    expect(bot.enemy.dist).toBeLessThanOrEqual(12); // grunts stop at 11 m
    const shots = events.filter((e) => e.kind === 'shoot');
    expect(shots.length).toBeGreaterThan(0);
    expect(shots[0].id).toBe(BOT_ID_BASE);
    expect(shots[0].targetId).toBe(1);
    expect(Number.isFinite(shots[0].dir.x)).toBe(true);
  });

  it('leaves a target that walks out of engage range', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    const target = { id: 1, x: 0, y: 0, z: ENGAGE_RANGE + 5 };
    const c = ctx({ combatants: [target] });
    updateBots([bot], c, 1 / 60);
    expect(bot.roaming).toBe(true);
    expect(bot.targetId).toBe(0);
  });
});

describe('bots: roaming', () => {
  it('walks the waypoint ring when nobody is in range', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    const c = ctx({ combatants: [{ id: 1, x: 150, y: 0, z: 0 }] });
    run([bot], c, 4);
    expect(bot.roaming).toBe(true);
    expect(bot.enemy.z).toBeGreaterThan(5); // heading for waypoint 0 at z = 30
  });

  it('advances to the next waypoint once it arrives', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    const c = ctx({ combatants: [] });
    expect(bot.waypoint).toBe(0);
    run([bot], c, 8); // 4.4 m/s covers the 18 m to the waypoint radius
    expect(bot.waypoint).toBe(1);
  });

  it('does not shoot at the ground it is walking to', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    // A waypoint well inside grunt firing range: without the roam filter the
    // bot would open fire on an empty patch of site.
    const c = ctx({ combatants: [], waypoints: [{ x: 0, y: 0, z: 14 }, { x: 0, y: 0, z: -14 }] });
    const events = run([bot], c, 6);
    expect(events.filter((e) => e.kind === 'shoot')).toHaveLength(0);
    expect(bot.roaming).toBe(true);
  });

  it('stands still rather than throwing when there is nowhere to roam', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    const c = { level: LEVEL, spawns: [], waypoints: [], combatants: [], rng: seededRng() };
    expect(() => run([bot], c, 1)).not.toThrow();
    expect(bot.enemy.z).toBe(0);
  });
});

describe('bots: death and respawn', () => {
  it('comes back three seconds after it dies', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    const c = ctx({ combatants: [{ id: 1, x: 0, y: 0, z: 10 }] });
    expect(damageBot(bot, 999, { x: 0, z: 1 })).toBe(true);
    expect(bot.enemy.state).toBe('dead');

    const early = run([bot], c, RESPAWN_SECONDS - 0.2);
    expect(early.filter((e) => e.kind === 'respawn')).toHaveLength(0);
    expect(bot.enemy.state).toBe('dead');

    const late = run([bot], c, 0.4);
    const respawn = late.find((e) => e.kind === 'respawn');
    expect(respawn).toBeTruthy();
    expect(respawn.id).toBe(BOT_ID_BASE);
    expect(bot.enemy.hp).toBe(bot.enemy.maxHp);
    expect(bot.enemy.state).not.toBe('dead');
    expect(bot.id).toBe(BOT_ID_BASE); // same id, so the scoreboard row survives
  });

  it('respawns away from whoever killed it', () => {
    const bot = ready(makeBot({ x: -60, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    const killer = { id: 1, x: -60, y: 0, z: 0 };
    damageBot(bot, 999);
    run([bot], ctx({ combatants: [killer] }), RESPAWN_SECONDS + 0.1);
    expect(Math.hypot(bot.enemy.x - killer.x, bot.enemy.z - killer.z)).toBeGreaterThan(50);
  });

  it('fires no events while it is lying there', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    damageBot(bot, 999);
    const events = run([bot], ctx({ combatants: [{ id: 1, x: 0, y: 0, z: 5 }] }), 2);
    expect(events).toHaveLength(0);
  });
});

describe('bots: the grapple hook', () => {
  it('calls the hook with the bot and its target and remembers the anchor', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng([0]) }));
    bot.grappleCool = 0;
    const target = { id: 1, x: 0, y: 0, z: 20 };
    const calls = [];
    const c = ctx({
      combatants: [target],
      rng: seededRng([0]), // 0 < GRAPPLE_CHANCE, so it takes the shot
      grapple: (b, t) => {
        calls.push([b.id, t.id]);
        return { x: 0, y: 18, z: 10 };
      },
    });
    const events = updateBots([bot], c, 1 / 60);
    expect(calls).toEqual([[BOT_ID_BASE, 1]]);
    expect(bot.grappling).toBe(true);
    expect(bot.anchor).toEqual({ x: 0, y: 18, z: 10 });
    expect(events.find((e) => e.kind === 'grapple')).toMatchObject({ id: BOT_ID_BASE, targetId: 1 });
  });

  it('skips the grapple entirely when no hook is provided', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng([0]) }));
    bot.grappleCool = 0;
    const c = ctx({ combatants: [{ id: 1, x: 0, y: 0, z: 20 }], rng: seededRng([0]) });
    const events = run([bot], c, 3);
    expect(events.filter((e) => e.kind === 'grapple')).toHaveLength(0);
    expect(bot.grappling).toBe(false);
  });

  it('does not grapple a target it could walk to', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng([0]) }));
    bot.grappleCool = 0;
    let called = 0;
    const c = ctx({
      combatants: [{ id: 1, x: 0, y: 0, z: 6 }], // inside GRAPPLE_MIN_RANGE
      rng: seededRng([0]),
      grapple: () => { called++; return null; },
    });
    updateBots([bot], c, 1 / 60);
    expect(called).toBe(0);
  });

  it('goes on cooldown so it does not grapple every frame', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng([0]) }));
    bot.grappleCool = 0;
    let called = 0;
    const c = ctx({
      combatants: [{ id: 1, x: 0, y: 0, z: 20 }],
      rng: seededRng([0]),
      grapple: () => { called++; return { x: 0, y: 18, z: 10 }; },
    });
    run([bot], c, 5);
    expect(called).toBe(1);
  });

  it('drops the rope when it dies', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng([0]) }));
    bot.grappling = true;
    bot.anchor = { x: 1, y: 2, z: 3 };
    damageBot(bot, 999);
    updateBots([bot], ctx({ combatants: [] }), 1 / 60);
    expect(bot.grappling).toBe(false);
    expect(bot.anchor).toBe(null);
  });
});

describe('bots: handoff and the wire', () => {
  it('seeds carry enough for a new host to carry on', () => {
    const bots = [];
    const c = ctx();
    while (reconcileBots(bots, 0, c)) { /* fill */ }
    bots.forEach(ready);
    run(bots, ctx({ combatants: bots.map((b) => ({ id: b.id, x: b.enemy.x, y: b.enemy.y, z: b.enemy.z })) }), 1);
    damageBot(bots[2], 999);

    const seeds = botSeeds(bots);
    expect(seeds).toHaveLength(4);
    expect(seeds[2].dead).toBe(true);

    const adopted = restoreBots(seeds, { rng: seededRng() });
    expect(adopted.map((b) => b.id)).toEqual(bots.map((b) => b.id));
    expect(adopted.map((b) => b.slot)).toEqual(bots.map((b) => b.slot));
    expect(adopted[2].enemy.state).toBe('dead');
    // Live bots skip the draft-in reveal, they were already on the sheet.
    expect(adopted[0].enemy.state).toBe('hunt');
    expect(adopted[0].enemy.x).toBeCloseTo(bots[0].enemy.x, 6);
    expect(adopted[0].waypoint).toBe(bots[0].waypoint);
  });

  it('an adopted bot keeps fighting straight away', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    const adopted = restoreBots(botSeeds([bot]), { rng: seededRng() })[0];
    const c = ctx({ combatants: [{ id: 1, x: 0, y: 0, z: 20 }] });
    const events = run([adopted], c, 4);
    expect(events.filter((e) => e.kind === 'shoot').length).toBeGreaterThan(0);
  });

  it('converts to the shape the codec packs and survives a round trip', () => {
    const bot = ready(makeBot({ x: 4.5, y: 0, z: -9.25 }, { id: BOT_ID_BASE, rng: seededRng() }));
    bot.enemy.facing = 1.1;
    bot.enemy.hp = 64;
    const actor = botToActor(bot);
    expect(actor).toMatchObject({ id: BOT_ID_BASE, bot: true, hp: 64, weapon: 'rifle' });
    const back = unpackState(packState([actor], 1)).actors[0];
    expect(back.id).toBe(BOT_ID_BASE);
    expect(back.bot).toBe(true);
    expect(back.dead).toBe(false);
    expect(back.x).toBeCloseTo(4.5, 3);
    expect(back.z).toBeCloseTo(-9.25, 3);
    expect(back.yaw).toBeCloseTo(1.1, 4);
  });

  it('a dead bot packs as dead', () => {
    const bot = ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng() }));
    damageBot(bot, 999);
    expect(unpackState(packState([botToActor(bot)])).actors[0].dead).toBe(true);
  });

  it('a full roster of four bots packs well inside the message cap', () => {
    const bots = [];
    const c = ctx();
    while (reconcileBots(bots, 0, c)) { /* fill */ }
    expect(packState(bots.map(botToActor), 0).byteLength).toBeLessThan(200);
  });
});

describe('bots: determinism', () => {
  it('two bots with the same seed walk the same path', () => {
    const build = () => ready(makeBot({ x: 0, y: 0, z: 0 }, { id: BOT_ID_BASE, rng: seededRng([0.25, 0.75]) }));
    const a = build();
    const b = build();
    run([a], ctx({ combatants: [{ id: 1, x: 0, y: 0, z: 20 }], rng: seededRng([0.25, 0.75]) }), 3);
    run([b], ctx({ combatants: [{ id: 1, x: 0, y: 0, z: 20 }], rng: seededRng([0.25, 0.75]) }), 3);
    expect(a.enemy.x).toBe(b.enemy.x);
    expect(a.enemy.z).toBe(b.enemy.z);
    expect(a.enemy.cool).toBe(b.enemy.cool);
  });
});
