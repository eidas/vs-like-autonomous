import type { FrameInput } from '@game/sim-core';

export class KeyboardInput {
  private keys = new Set<string>();
  private _pendingChoose: number | undefined = undefined;

  constructor() {
    window.addEventListener('keydown', e => {
      this.keys.add(e.code);
      // Digit1/Digit2/Digit3 → choose 0/1/2
      if (e.code === 'Digit1') this._pendingChoose = 0;
      else if (e.code === 'Digit2') this._pendingChoose = 1;
      else if (e.code === 'Digit3') this._pendingChoose = 2;
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
  }

  read(hasPendingOffer = false): FrameInput {
    let mx = 0;
    let my = 0;
    if (!hasPendingOffer) {
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my += 1;
    }

    const choose = this._pendingChoose;
    if (choose !== undefined) {
      this._pendingChoose = undefined;
      return { moveX: mx, moveY: my, choose };
    }
    return { moveX: mx, moveY: my };
  }
}
