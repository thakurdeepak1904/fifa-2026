import { ControlInput, ControlScheme } from '../game/types';
import { KEY_BINDINGS, KeyBindings } from './keyBindings';

export { KEY_BINDINGS } from './keyBindings';
export type { KeyBindings } from './keyBindings';

/** Keys that may be adopted as "held" from OS auto-repeat (movement/sprint only, never actions). */
function holdOnlyKeys(b: KeyBindings): Set<string> {
  return new Set([...b.up, ...b.down, ...b.left, ...b.right, ...b.sprint]);
}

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
  private bindings: KeyBindings = KEY_BINDINGS.wasd;
  private holdOnly: Set<string> = holdOnlyKeys(KEY_BINDINGS.wasd);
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
    this.scheme = KEY_BINDINGS[scheme] ? scheme : 'wasd';
    this.bindings = KEY_BINDINGS[this.scheme];
    this.holdOnly = holdOnlyKeys(this.bindings);
    // Keys held under the old layout may mean something else now.
    this.clearAll();
  }

  public getScheme(): ControlScheme {
    return this.scheme;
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
      if (this.holdOnly.has(code)) this.keys.add(code);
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
    const b = this.bindings;
    const held = (codes: string[]) => codes.some((c) => this.keys.has(c));
    const pressed = (codes: string[]) => codes.some((c) => this.justPressed.has(c));
    const released = (codes: string[]) => codes.some((c) => this.justReleased.has(c));

    if (held(b.left)) moveX -= 1;
    if (held(b.right)) moveX += 1;
    if (held(b.up)) moveZ -= 1;
    if (held(b.down)) moveZ += 1;

    let sprint = held(b.sprint);
    let pass = held(b.pass);
    let passJP = pressed(b.pass);
    let shoot = held(b.shoot);
    let shootJR = released(b.shoot);
    let through = held(b.through);
    let throughJP = pressed(b.through);
    let lob = held(b.lob);
    let lobJP = pressed(b.lob);
    let switchJP = pressed(b.switchPlayer);
    let finesse = held(b.finesse);
    let chip = held(b.chip);
    let skillJP = pressed(b.skill);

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

    const holdTime = this.shootHoldTime;
    if (!shoot) {
      this.shootHoldTime = 0;
    }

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
      shootHoldTime: holdTime,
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
