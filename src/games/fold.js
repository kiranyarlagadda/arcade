// The lazy chunk entry: re-exports the game's two public names so the
// host's dynamic import of <arcade-game name="fold"> gets a module of its
// own, exactly as the ADDING A NEW GAME note in arcade-game.js describes.
export { meta, create } from './fold/index.js';