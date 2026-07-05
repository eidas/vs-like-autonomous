import { Application, Graphics, Text, TextStyle, Container } from 'pixi.js';
import { Simulation, Rng } from '@game/sim-core';
import { DEFAULT_CONTENT } from '@game/content';
import { KeyboardInput } from './input.js';

const WORLD_W = 30;
const WORLD_H = 20;
const DT = 1 / 60;

async function main() {
  const app = new Application();
  await app.init({
    width: 900,
    height: 600,
    backgroundColor: 0x1a1a2e,
    antialias: true,
  });
  document.body.appendChild(app.canvas);

  const scaleX = app.screen.width / WORLD_W;
  const scaleY = app.screen.height / WORLD_H;
  const scale = Math.min(scaleX, scaleY);

  // カメラはプレイヤーに追従（sim は無限平面なので viewport をプレイヤー中心に置く）
  let camX = 0;
  let camY = 0;

  function toScreenX(wx: number) { return app.screen.width / 2 + (wx - camX) * scale; }
  function toScreenY(wy: number) { return app.screen.height / 2 + (wy - camY) * scale; }

  // Use Rng for seed generation (renderer uses performance.now which is allowed at harness level)
  const seedRng = new Rng(Math.floor(performance.now()) >>> 0);
  const sim = new Simulation({ seed: seedRng.int(0xffffffff), content: DEFAULT_CONTENT });
  const keyboard = new KeyboardInput();

  const worldContainer = new Container();
  app.stage.addChild(worldContainer);

  const playerGfx = new Graphics();
  worldContainer.addChild(playerGfx);

  const enemyGfxPool: Graphics[] = [];
  const bulletGfxPool: Graphics[] = [];
  const gemGfxPool: Graphics[] = [];

  function getFromPool(pool: Graphics[], container: Container): Graphics {
    let g = pool.find(g => !g.visible);
    if (!g) { g = new Graphics(); container.addChild(g); pool.push(g); }
    g.visible = true;
    return g;
  }

  function hideAll(pool: Graphics[]) {
    for (const g of pool) g.visible = false;
  }

  const hudStyle = new TextStyle({ fill: 0xffffff, fontSize: 16, fontFamily: 'monospace' });
  const hpText = new Text({ text: '', style: hudStyle });
  const killText = new Text({ text: '', style: hudStyle });
  const timeText = new Text({ text: '', style: hudStyle });
  const levelText = new Text({ text: '', style: hudStyle });
  const xpText = new Text({ text: '', style: hudStyle });
  const deadText = new Text({ text: 'GAME OVER', style: new TextStyle({ fill: 0xff4444, fontSize: 48, fontFamily: 'monospace' }) });

  hpText.position.set(10, 10);
  killText.position.set(10, 30);
  timeText.position.set(10, 50);
  levelText.position.set(10, 70);
  xpText.position.set(10, 90);
  deadText.position.set(app.screen.width / 2 - 120, app.screen.height / 2 - 30);
  deadText.visible = false;

  app.stage.addChild(hpText, killText, timeText, levelText, xpText, deadText);

  // Offer panel
  const offerPanel = new Container();
  const offerBg = new Graphics();
  offerBg.roundRect(0, 0, 500, 160, 8);
  offerBg.fill({ color: 0x000033, alpha: 0.92 });
  offerPanel.addChild(offerBg);

  const offerTitle = new Text({ text: 'LEVEL UP! Choose an upgrade:', style: new TextStyle({ fill: 0xffee44, fontSize: 16, fontFamily: 'monospace' }) });
  offerTitle.position.set(10, 10);
  offerPanel.addChild(offerTitle);

  const choiceTexts: Text[] = [];
  for (let i = 0; i < 3; i++) {
    const t = new Text({ text: '', style: new TextStyle({ fill: 0xaaffaa, fontSize: 13, fontFamily: 'monospace' }) });
    t.position.set(10, 34 + i * 38);
    offerPanel.addChild(t);
    choiceTexts.push(t);
  }

  offerPanel.position.set(app.screen.width / 2 - 250, app.screen.height / 2 - 90);
  offerPanel.visible = false;
  app.stage.addChild(offerPanel);

  let acc = 0;
  let lastTime = performance.now();

  app.ticker.add(() => {
    const now = performance.now();
    const elapsed = (now - lastTime) / 1000;
    lastTime = now;

    const snap = sim.snapshot();

    if (!sim.isEnded()) {
      if (snap.pendingOffer !== null) {
        // Show offer, wait for 1/2/3 keypress
        offerPanel.visible = true;
        const choices = snap.pendingOffer.choices;
        for (let i = 0; i < 3; i++) {
          const choice = choices[i];
          choiceTexts[i]!.text = choice
            ? `[${i + 1}] ${choice.label}`
            : '';
        }
        // Pass input to sim so it can consume the choose key
        sim.step(keyboard.read(true));
      } else {
        offerPanel.visible = false;
        acc += elapsed;
        while (acc >= DT) {
          sim.step(keyboard.read(false));
          acc -= DT;
        }
      }
    } else {
      offerPanel.visible = false;
    }

    const currentSnap = sim.snapshot();
    camX = currentSnap.playerX;
    camY = currentSnap.playerY;

    // draw player
    playerGfx.clear();
    playerGfx.circle(toScreenX(currentSnap.playerX), toScreenY(currentSnap.playerY), 8);
    playerGfx.fill(0x44aaff);

    // draw enemies
    hideAll(enemyGfxPool);
    for (const e of currentSnap.enemies) {
      const g = getFromPool(enemyGfxPool, worldContainer);
      g.clear();
      g.circle(toScreenX(e.x), toScreenY(e.y), 7);
      g.fill(0xff4444);
    }

    // draw bullets
    hideAll(bulletGfxPool);
    for (const b of currentSnap.bullets) {
      const g = getFromPool(bulletGfxPool, worldContainer);
      g.clear();
      g.circle(toScreenX(b.x), toScreenY(b.y), 4);
      g.fill(0xffee44);
    }

    // draw gems
    hideAll(gemGfxPool);
    for (const gem of currentSnap.gems) {
      const g = getFromPool(gemGfxPool, worldContainer);
      g.clear();
      g.circle(toScreenX(gem.x), toScreenY(gem.y), 3);
      g.fill(0x44ff88);
    }

    // HUD
    const hpPct = Math.max(0, currentSnap.playerHp / currentSnap.playerMaxHp * 100).toFixed(0);
    hpText.text = `HP: ${hpPct}%`;
    killText.text = `Kills: ${currentSnap.kills}`;
    timeText.text = `Time: ${currentSnap.elapsedSec.toFixed(1)}s`;
    levelText.text = `Level: ${currentSnap.level}`;
    const xpBar = `XP: ${currentSnap.xp}/${currentSnap.xpForNextLevel}`;
    xpText.text = xpBar;

    if (currentSnap.ended && currentSnap.endedReason === 'died') {
      deadText.visible = true;
    }
  });
}

main();
