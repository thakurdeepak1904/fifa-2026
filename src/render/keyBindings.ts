import { ControlScheme } from '../game/types';

export interface KeyBindings {
  up: string[];
  down: string[];
  left: string[];
  right: string[];
  sprint: string[];
  pass: string[];
  shoot: string[];
  through: string[];
  lob: string[];
  switchPlayer: string[];
  finesse: string[];
  chip: string[];
  skill: string[];
  /** Short key names for the on-screen hints and the controls table. */
  labels: {
    move: string;
    sprint: string;
    pass: string;
    shoot: string;
    through: string;
    lob: string;
    switchPlayer: string;
    finesse: string;
    chip: string;
    skill: string;
  };
}

/**
 * Keyboard layouts for the two control schemes.
 * - wasd: move with WASD (arrow keys also move), actions on the right hand (J/K/L/I).
 * - arrows: move with the arrow keys only, actions on the left hand (S pass, D shoot, W through, A lob).
 */
export const KEY_BINDINGS: Record<ControlScheme, KeyBindings> = {
  wasd: {
    up: ['KeyW', 'ArrowUp'],
    down: ['KeyS', 'ArrowDown'],
    left: ['KeyA', 'ArrowLeft'],
    right: ['KeyD', 'ArrowRight'],
    sprint: ['ShiftLeft', 'ShiftRight'],
    pass: ['KeyJ', 'KeyX', 'Enter'],
    shoot: ['KeyK', 'Space'],
    through: ['KeyL', 'KeyZ'],
    lob: ['KeyI', 'KeyV'],
    switchPlayer: ['KeyQ', 'Tab'],
    finesse: ['KeyE'],
    chip: ['KeyR'],
    skill: ['KeyF'],
    labels: {
      move: 'WASD / Arrows', sprint: 'Shift', pass: 'J / X / Enter', shoot: 'K / Space', through: 'L / Z',
      lob: 'I / V', switchPlayer: 'Q / Tab', finesse: 'E', chip: 'R', skill: 'F',
    },
  },
  arrows: {
    up: ['ArrowUp'],
    down: ['ArrowDown'],
    left: ['ArrowLeft'],
    right: ['ArrowRight'],
    sprint: ['ShiftLeft', 'ShiftRight'],
    pass: ['KeyS', 'KeyX', 'Enter'],
    shoot: ['KeyD', 'Space'],
    through: ['KeyW', 'KeyZ'],
    lob: ['KeyA', 'KeyV'],
    switchPlayer: ['KeyQ', 'Tab'],
    finesse: ['KeyE'],
    chip: ['KeyR'],
    skill: ['KeyF'],
    labels: {
      move: 'Arrows', sprint: 'Shift', pass: 'S / X / Enter', shoot: 'D / Space', through: 'W / Z',
      lob: 'A / V', switchPlayer: 'Q / Tab', finesse: 'E', chip: 'R', skill: 'F',
    },
  },
};

/** Bindings for a scheme, falling back to WASD for an unknown value. */
export function getKeyBindings(scheme: ControlScheme | string | undefined): KeyBindings {
  return KEY_BINDINGS[scheme as ControlScheme] ?? KEY_BINDINGS.wasd;
}
