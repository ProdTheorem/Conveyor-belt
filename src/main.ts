import Phaser from 'phaser';
import '@fontsource/rubik/latin-400.css';
import '@fontsource/rubik/latin-500.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import { MainScene } from './game/MainScene';
import { LAYOUT } from './game/layout';
import { PALETTE } from './game/palette';

/** Phaser draws text once, so the fonts must be loaded before the first frame (or a fallback shows for good). */
async function loadFonts(): Promise<void> {
  const faces = ['400 16px Rubik', '500 16px Rubik', '400 16px "JetBrains Mono"', '700 16px "JetBrains Mono"'];
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 3000));
  try {
    await Promise.race([Promise.all(faces.map((f) => document.fonts.load(f))), timeout]);
  } catch (e) {
    console.error('fonts: could not load', e);
  }
}

document.body.style.background = PALETTE.background;
void loadFonts().then(() => {
  new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    width: LAYOUT.width,
    height: LAYOUT.height,
    backgroundColor: PALETTE.background,
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [MainScene],
  });
});
