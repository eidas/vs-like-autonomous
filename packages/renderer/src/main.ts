import { Application, Graphics, Text, TextStyle, Container } from 'pixi.js';
import { Simulation } from '@game/sim-core';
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
  const offsetX = app.screen.width / 2;
  const offsetY = app.screen.height / 2;

  function toScreenX(wx: number) { return offsetX + wx * scale; }
  function toScreenY(wy: number) { return offsetY + wy * scale; }

  const sim = new Simulation({ seed: Math.floor(Math.random() * 0xffffffff), content: DEFAULT_CONTENT });
  const keyboard = new KeyboardInput();

  const worldContainer = new Container();
  app.stage.addChild(worldContainer);

  const playerGfx = new Graphics();
  worldContainer.addChild(playerGfx);

  const enemyGfxPool: Graphics[] = [];
  const bulletGfxPool: Graphics[] = [];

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
  const deadText = new Text({ text: 'GAME OVER', style: new TextStyle({ fill: 0xff4444, fontSize: 48, fontFamily: 'monospace' }) });

  hpText.position.set(10, 10);
  killText.position.set(10, 30);
  timeText.position.set(10, 50);
  deadText.position.set(app.screen.width / 2 - 120, app.screen.height / 2 - 30);
  deadText.visible = false;

  app.stage.addChild(hpText, killText, timeText, deadText);

  let acc = 0;
  let lastTime = performance.now();

  app.ticker.add(() => {
    const now = performance.now();
    const elapsed = (now - lastTime) / 1000;
    lastTime = now;

    if (!sim.isEnded()) {
      acc += elapsed;
      while (acc >= DT) {
        sim.step(keyboard.read());
        acc -= DT;
      }
    }

    const snap = sim.snapshot();

    // draw player
    playerGfx.clear();
    playerGfx.circle(toScreenX(snap.playerX), toScreenY(snap.playerY), 8);
    playerGfx.fill(0x44aaff);

    // draw enemies
    hideAll(enemyGfxPool);
    for (const e of snap.enemies) {
      const g = getFromPool(enemyGfxPool, worldContainer);
      g.clear();
      g.circle(toScreenX(e.x), toScreenY(e.y), 7);
      g.fill(0xff4444);
    }

    // draw bullets
    hideAll(bulletGfxPool);
    for (const b of snap.bullets) {
      const g = getFromPool(bulletGfxPool, worldContainer);
      g.clear();
      g.circle(toScreenX(b.x), toScreenY(b.y), 4);
      g.fill(0xffee44);
    }

    // HUD
    const hpPct = Math.max(0, snap.playerHp / snap.playerMaxHp * 100).toFixed(0);
    hpText.text = `HP: ${hpPct}%`;
    killText.text = `Kills: ${snap.kills}`;
    timeText.text = `Time: ${snap.elapsedSec.toFixed(1)}s`;

    if (snap.ended && snap.endedReason === 'died') {
      deadText.visible = true;
    }
  });
}

main();
