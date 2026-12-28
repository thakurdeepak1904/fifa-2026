import { ControlInput, ControlScheme } from '../game/types';

/** Keys that may be adopted as "held" from OS auto-repeat (movement/sprint only, never actions). */
const HOLD_ONLY_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight',
]);

// Standard gamepad mapping
const PAD_START = 9;

export class InputManager {
  private keys = new Set<string>();
  private justPressed = new Set<string>();
  private justReleased = new Set<string>();
  private shootHoldTime = 0;
  private wasShootDown = false;
  private onPauseCallback?: () => void;
  private onCameraCallback?: () => void;
  private scheme: ControlScheme = 'wasd';
  private enabled = true;
  private prevPadButtons = new Set<number>();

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

  /**
   * Disable gameplay input (e.g. while a pause menu is open). While disabled only the pause
   * keys are handled and Tab/Space keep their default behaviour for menu navigation.
   * Any state recorded so far is dropped so it cannot leak into play on resume.
   */
  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.clearAll();
  }

  public clearAll(): void {
    this.keys.clear();
    this.justPressed.clear();
    this.justReleased.clear();
    this.shootHoldTime = 0;
    this.wasShootDown = false;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    const tag = (e.target as HTMLElement | null)?.tagName;
    // Form controls keep their keys, except Escape so the pause menu can always be closed.
    if ((tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') && code !== 'Escape') return;

    if (!this.enabled) {
      if (!e.repeat && (code === 'Escape' || code === 'KeyP')) this.onPauseCallback?.();
      return;
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(code)) {
      e.preventDefault();
    }

    // OS auto-repeat of a key we never saw go down (held before we attached / before resume)
    // is not a fresh press. Movement/sprint keys are adopted as held so movement continues.
    if (e.repeat && !this.keys.has(code)) {
      if (HOLD_ONLY_KEYS.has(code)) this.keys.add(code);
      return;
    }

    if (!this.keys.has(code)) {
      this.justPressed.add(code);
      if (code === 'Escape' || code === 'KeyP') {
        this.onPauseCallback?.();
      }
      if (code === 'KeyC') this.onCameraCallback?.();
    }
    this.keys.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (!this.enabled) return;
    const code = e.code;
    if (this.keys.has(code)) {
      this.justReleased.add(code);
    }
    this.keys.delete(code);
  }

  private readPad(): Gamepad | null {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    const pads = Array.from(navigator.getGamepads() || []);
    return pads.find((g): g is Gamepad => !!g && g.connected) || null;
  }

  private padButtonsNow(gp: Gamepad | null): Set<number> {
    const now = new Set<number>();
    gp?.buttons.forEach((b, i) => {
      if (b?.pressed) now.add(i);
    });
    return now;
  }

  /**
   * Poll only the gamepad Start button (pause toggle). Call on frames where sample() is not
   * called (e.g. while paused) so Start can also resume and held buttons don't fire on resume.
   */
  public pollSystemButtons(): void {
    const padNow = this.padButtonsNow(this.readPad());
    if (padNow.has(PAD_START) && !this.prevPadButtons.has(PAD_START)) this.onPauseCallback?.();
    this.prevPadButtons = padNow;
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

    // Optional Gamepad API polling (first connected pad; buttons are edge-detected per frame)
    const gp = this.readPad();
    const padNow = this.padButtonsNow(gp);
    if (gp) {
      const jp = (i: number) => padNow.has(i) && !this.prevPadButtons.has(i);
      const deadzone = 0.2;
      if (Math.abs(gp.axes[0] || 0) > deadzone) moveX = gp.axes[0];
      if (Math.abs(gp.axes[1] || 0) > deadzone) moveZ = gp.axes[1];
      if ((gp.buttons[7]?.value || 0) > 0.35) sprint = true; // RT
      if (padNow.has(0)) pass = true; // A
      if (jp(0)) passJP = true;
      if (padNow.has(1)) shoot = true; // B
      if (padNow.has(2)) lob = true; // X
      if (jp(2)) lobJP = true;
      if (padNow.has(3)) through = true; // Y
      if (jp(3)) throughJP = true;
      if (jp(4)) switchJP = true; // LB
      if (padNow.has(5)) finesse = true; // RB
      if (jp(10)) skillJP = true; // RS click
      if (jp(PAD_START)) this.onPauseCallback?.(); // Start
    }
    this.prevPadButtons = padNow;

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
