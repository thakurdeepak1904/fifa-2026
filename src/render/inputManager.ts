import { ControlInput, ControlScheme } from '../game/types';

export class InputManager {
  private keys = new Set<string>();
  private justPressed = new Set<string>();
  private justReleased = new Set<string>();
  private shootHoldTime = 0;
  private wasShootDown = false;
  private onPauseCallback?: () => void;
  private onCameraCallback?: () => void;
  private scheme: ControlScheme = 'wasd';

  private boundKeyDown = (e: KeyboardEvent) => this.handleKeyDown(e);
  private boundKeyUp = (e: KeyboardEvent) => this.handleKeyUp(e);
  private boundBlur = () => this.clearAll();

  public attach(opts: { onPause?: () => void; onCamera?: () => void } = {}): void {
    this.onPauseCallback = opts.onPause;
    this.onCameraCallback = opts.onCamera;
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
  }

  public detach(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    this.clearAll();
  }

  public setScheme(scheme: ControlScheme): void {
    this.scheme = scheme;
  }

  public clearAll(): void {
    this.keys.clear();
    this.justPressed.clear();
    this.justReleased.clear();
    this.shootHoldTime = 0;
    this.wasShootDown = false;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(code)) {
      e.preventDefault();
    }

    if (!this.keys.has(code)) {
      this.justPressed.add(code);
      if (code === 'Escape' || code === 'KeyP') {
        this.onPauseCallback?.();
      }
      if (code === 'KeyC' || code === 'Digit1' || code === 'Digit2' || code === 'Digit3' || code === 'Digit4') {
        if (code === 'KeyC') this.onCameraCallback?.();
      }
    }
    this.keys.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    const code = e.code;
    if (this.keys.has(code)) {
      this.justReleased.add(code);
    }
    this.keys.delete(code);
  }

  public sample(dt: number): ControlInput {
    let moveX = 0;
    let moveZ = 0;

    // Tele broadcast screen: +X is right, -X is left, +Z is down (towards camera), -Z is up
    const useLeft = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const useRight = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const useUp = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const useDown = this.keys.has('KeyS') || this.keys.has('ArrowDown');

    if (useLeft) moveX -= 1;
    if (useRight) moveX += 1;
    if (useUp) moveZ -= 1;
    if (useDown) moveZ += 1;

    let sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    let pass = this.keys.has('KeyJ') || this.keys.has('KeyX') || this.keys.has('Enter');
    let passJP = this.justPressed.has('KeyJ') || this.justPressed.has('KeyX') || this.justPressed.has('Enter');
    let shoot = this.keys.has('KeyK') || this.keys.has('Space');
    let shootJR = this.justReleased.has('KeyK') || this.justReleased.has('Space');
    let through = this.keys.has('KeyL') || this.keys.has('KeyZ');
    let throughJP = this.justPressed.has('KeyL') || this.justPressed.has('KeyZ');
    let lob = this.keys.has('KeyI') || this.keys.has('KeyV');
    let lobJP = this.justPressed.has('KeyI') || this.justPressed.has('KeyV');
    let switchJP = this.justPressed.has('KeyQ') || this.justPressed.has('Tab');
    let finesse = this.keys.has('KeyE');
    let chip = this.keys.has('KeyR');
    let skillJP = this.justPressed.has('KeyF');

    // Optional Gamepad API polling
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads[0];
    if (gp && gp.connected) {
      const deadzone = 0.2;
      if (Math.abs(gp.axes[0] || 0) > deadzone) moveX = gp.axes[0];
      if (Math.abs(gp.axes[1] || 0) > deadzone) moveZ = gp.axes[1];
      if ((gp.buttons[7]?.value || 0) > 0.35) sprint = true; // RT
      if (gp.buttons[0]?.pressed) pass = true; // A
      if (gp.buttons[1]?.pressed) shoot = true; // B
      if (gp.buttons[2]?.pressed) lob = true; // X
      if (gp.buttons[3]?.pressed) through = true; // Y
      if (gp.buttons[4]?.pressed) switchJP = true; // LB
      if (gp.buttons[5]?.pressed) finesse = true; // RB
    }

    if (shoot) {
      this.shootHoldTime = Math.min(1.2, this.shootHoldTime + dt);
      this.wasShootDown = true;
    } else if (this.wasShootDown) {
      shootJR = true;
      this.wasShootDown = false;
    }

    const held = this.shootHoldTime;
    if (!shoot) {
      this.shootHoldTime = 0;
    }

    void this.scheme;
    this.justPressed.clear();
    this.justReleased.clear();

    return {
      moveX: Math.max(-1, Math.min(1, moveX)),
      moveZ: Math.max(-1, Math.min(1, moveZ)),
      sprint,
      pass,
      passJustPressed: passJP,
      shoot,
      shootJustReleased: shootJR,
      shootHoldTime: held,
      throughBall: through,
      throughJustPressed: throughJP,
      lob,
      lobJustPressed: lobJP,
      switchPlayerJustPressed: switchJP,
      finesse,
      chip,
      skillMoveJustPressed: skillJP,
    };
  }
}
