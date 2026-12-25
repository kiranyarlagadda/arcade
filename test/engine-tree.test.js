// The search is only as fast as the rules under it, and the rules have a lot
// of shortcuts for the search's sake. These pin what a shortcut must never
// change: the exact tree. Same move, same score, same number of nodes.
import { describe, expect, it } from 'vitest';
import { search } from '../src/engine/search.js';
import { LEVELS, think } from '../src/engine/levels.js';
import * as chess from '../src/games/chess/adapter.js';
import * as chessRules from '../src/games/chess/rules.js';
import * as draughts from '../src/games/draughts/adapter.js';
import * as draughtsRules from '../src/games/draughts/rules.js';

const KIWIPETE = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
const ITALIAN = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 8';
const PINNED_EP = '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1';
const PROMOTIONS = 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1';

const TREES = [
  ['chess', chess, undefined, 4, false, 'b1c3', 0, 3269],
  ['chess', chess, KIWIPETE, 4, false, 'e2a6', 50, 8465],
  ['chess', chess, ITALIAN, 4, false, 'c1g5', -15, 9136],
  ['chess', chess, PINNED_EP, 4, true, 'b4f4', 90, 2024],
  ['draughts', draughts, undefined, 8, false, 'g3-h4', -4, 17902],
  ['draughts', draughts, undefined, 8, true, 'c3-b4', 2, 32696],
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('engine tree', () => {
  it.each(TREES)('%s searches the same tree', (_name, { game, createState }, fen, maxDepth, quiescence, moveKey, score, nodes) => {
    const result = search(game, createState(fen), { maxDepth, quiescence, rng: () => 0.5 });
    expect({ moveKey: result.moveKey, score: result.score, nodes: result.nodes }).toEqual({ moveKey, score, nodes });
  });

  it.each([
    ['chess', chess, chessRules, [undefined, KIWIPETE, PINNED_EP, PROMOTIONS]],
    ['draughts', draughts, draughtsRules, [undefined]],
  ])('%s shortcuts agree with the full move list over random games', (_name, { game }, rules, fens) => {
    const rng = mulberry32(7);
    for (let run = 0; run < 24; run++) {
      const pos = rules.createPosition(fens[run % fens.length]);
      for (let ply = 0; ply < 120; ply++) {
        const moves = game.moves(pos);
        expect(rules.hasLegalMove(pos)).toBe(moves.length > 0);
        expect(game.captures(pos)).toEqual(moves.filter((move) => game.isCapture(move)));
        // History aside, a position reached by play hashes like one read from its FEN.
        expect(rules.createPosition(rules.toFen(pos)).hash).toBe(pos.hash);
        if (rules.status(pos).over) break;
        rules.makeMove(pos, moves[Math.floor(rng() * moves.length)]);
      }
    }
  });
});

describe('node allowance', () => {
  it('gives every level a game offers an allowance in whole clock checks', () => {
    for (const [{ NODE_LIMITS }, levels] of [[chess, 4], [draughts, 3]]) {
      expect(Object.keys(NODE_LIMITS)).toHaveLength(levels);
      for (const limit of Object.values(NODE_LIMITS)) expect(limit % 2048).toBe(0);
    }
  });

  it('stops the search with time to spare and leaves the position as it was', () => {
    const pos = chess.createState(KIWIPETE);
    const result = think(chess.game, pos, LEVELS[4], { rng: () => 0.5, now: () => 0, maxNodes: 8192 });
    expect(result.nodes).toBe(8192);
    expect(result.move).not.toBeNull();
    expect(chessRules.toFen(pos)).toBe(KIWIPETE);
  });
});
