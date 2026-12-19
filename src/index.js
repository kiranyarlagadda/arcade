// Importing this module registers the <arcade-game> custom element.
//
//   import 'arcade';
//   // then, anywhere in your HTML:
//   // <arcade-game name="aim"></arcade-game>
//
// The named exports are only needed if you want to build your own UI around it
// (a picker, a tab bar) rather than just dropping tags on a page.

import './arcade-game.js';

export { GAME_NAMES, GAMES } from './arcade-game.js';

// Titles and one-liners for a game picker, kept here so a page can show the
// whole roster without importing any game module. Keep in step with each
// game's meta.
export const GAME_INFO = {
  aim: { title: 'Aim Trainer', tag: 'reflex', blurb: 'Timed target runs, on a grid or loose.' },
  chess: { title: 'Chess', tag: 'strategy', blurb: 'Four levels, my own engine.' },
  draughts: { title: 'Draughts', tag: 'strategy', blurb: 'Checkers on the same engine as chess.' },
  blueprint: { title: 'Blueprint', tag: 'shooter', blurb: 'A first-person wave shooter, drawn as one.' },
  cascade: {title:'Cascade',tag:'puzzle',blurb:'I bridge gaps with glazed shards and crack the seams to set off chain reactions.'},
  volley: { title: 'Volley', tag: 'reflex', blurb: 'I catch the ball dead centre to bank a curve, then bend my next shot past a friend or the CPU.' },
  fold: { title: 'Fold Ferry', tag: 'puzzle', blurb: 'I fold a paper sea to stamp every ticket and ferry the mail home.' },
  apogee: { title: 'Apogee', tag: 'reflex', blurb: 'Time your release to scoop up orbital mail and stick the landing.' },
  switchyard: { title: 'Switchyard', tag: 'strategy', blurb: 'Flip the points, dispatch tiny night trains and keep one block clear until dawn.' },
  undertow: { title: 'Undertow', tag: 'survival', blurb: 'I dive for living lights and gamble my last breath on one more catch.' },
  echo: { title: 'Echo Orchard', tag: 'rhythm', blurb: 'Four birds sing a pattern. Tap it back, silences and all, to ripen the orchard.' },
  drift: { title: 'Dusk Drift', tag: 'racing', blurb: 'I slide through eight gates on the salt flats and chase my best ghost.' },
};
