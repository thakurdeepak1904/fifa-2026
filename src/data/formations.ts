import { FormationId, FormationSlot, Position, PlayerData } from '../game/types';

export const FORMATIONS: Record<FormationId, { label: string; description: string; slots: FormationSlot[] }> = {
  '4-3-3': {
    label: '4-3-3 Attack',
    description: 'High width, wing dominance, dynamic pressing front three.',
    slots: [
      { slotIndex: 0, position: 'GK', subPosition: 'GK', x: -0.92, z: 0 },
      { slotIndex: 1, position: 'DEF', subPosition: 'LB', x: -0.62, z: -0.72 },
      { slotIndex: 2, position: 'DEF', subPosition: 'CB', x: -0.68, z: -0.25 },
      { slotIndex: 3, position: 'DEF', subPosition: 'CB', x: -0.68, z: 0.25 },
      { slotIndex: 4, position: 'DEF', subPosition: 'RB', x: -0.62, z: 0.72 },
      { slotIndex: 5, position: 'MID', subPosition: 'CDM', x: -0.35, z: 0 },
      { slotIndex: 6, position: 'MID', subPosition: 'CM', x: -0.14, z: -0.44 },
      { slotIndex: 7, position: 'MID', subPosition: 'CM', x: -0.14, z: 0.44 },
      { slotIndex: 8, position: 'FWD', subPosition: 'LW', x: 0.34, z: -0.68 },
      { slotIndex: 9, position: 'FWD', subPosition: 'ST', x: 0.48, z: 0 },
      { slotIndex: 10, position: 'FWD', subPosition: 'RW', x: 0.34, z: 0.68 },
    ],
  },
  '4-4-2': {
    label: '4-4-2 Classic',
    description: 'Compact flat banks of four with twin striker partnership.',
    slots: [
      { slotIndex: 0, position: 'GK', subPosition: 'GK', x: -0.92, z: 0 },
      { slotIndex: 1, position: 'DEF', subPosition: 'LB', x: -0.64, z: -0.72 },
      { slotIndex: 2, position: 'DEF', subPosition: 'CB', x: -0.68, z: -0.25 },
      { slotIndex: 3, position: 'DEF', subPosition: 'CB', x: -0.68, z: 0.25 },
      { slotIndex: 4, position: 'DEF', subPosition: 'RB', x: -0.64, z: 0.72 },
      { slotIndex: 5, position: 'MID', subPosition: 'LW', x: -0.18, z: -0.72 },
      { slotIndex: 6, position: 'MID', subPosition: 'CM', x: -0.22, z: -0.24 },
      { slotIndex: 7, position: 'MID', subPosition: 'CM', x: -0.22, z: 0.24 },
      { slotIndex: 8, position: 'MID', subPosition: 'RW', x: -0.18, z: 0.72 },
      { slotIndex: 9, position: 'FWD', subPosition: 'ST', x: 0.42, z: -0.25 },
      { slotIndex: 10, position: 'FWD', subPosition: 'ST', x: 0.42, z: 0.25 },
    ],
  },
  '4-2-3-1': {
    label: '4-2-3-1 Modern',
    description: 'Double pivot security feeding a creative number 10.',
    slots: [
      { slotIndex: 0, position: 'GK', subPosition: 'GK', x: -0.92, z: 0 },
      { slotIndex: 1, position: 'DEF', subPosition: 'LB', x: -0.62, z: -0.72 },
      { slotIndex: 2, position: 'DEF', subPosition: 'CB', x: -0.68, z: -0.25 },
      { slotIndex: 3, position: 'DEF', subPosition: 'CB', x: -0.68, z: 0.25 },
      { slotIndex: 4, position: 'DEF', subPosition: 'RB', x: -0.62, z: 0.72 },
      { slotIndex: 5, position: 'MID', subPosition: 'CDM', x: -0.36, z: -0.26 },
      { slotIndex: 6, position: 'MID', subPosition: 'CDM', x: -0.36, z: 0.26 },
      { slotIndex: 7, position: 'MID', subPosition: 'LW', x: 0.08, z: -0.66 },
      { slotIndex: 8, position: 'MID', subPosition: 'CAM', x: 0.14, z: 0 },
      { slotIndex: 9, position: 'MID', subPosition: 'RW', x: 0.08, z: 0.66 },
      { slotIndex: 10, position: 'FWD', subPosition: 'ST', x: 0.50, z: 0 },
    ],
  },
  '3-5-2': {
    label: '3-5-2 Wingback',
    description: 'Midfield overload with aggressive flank coverage.',
    slots: [
      { slotIndex: 0, position: 'GK', subPosition: 'GK', x: -0.92, z: 0 },
      { slotIndex: 1, position: 'DEF', subPosition: 'CB', x: -0.66, z: -0.45 },
      { slotIndex: 2, position: 'DEF', subPosition: 'CB', x: -0.70, z: 0 },
      { slotIndex: 3, position: 'DEF', subPosition: 'CB', x: -0.66, z: 0.45 },
      { slotIndex: 4, position: 'MID', subPosition: 'LB', x: -0.18, z: -0.80 },
      { slotIndex: 5, position: 'MID', subPosition: 'CDM', x: -0.34, z: -0.26 },
      { slotIndex: 6, position: 'MID', subPosition: 'CM', x: -0.10, z: 0 },
      { slotIndex: 7, position: 'MID', subPosition: 'CDM', x: -0.34, z: 0.26 },
      { slotIndex: 8, position: 'MID', subPosition: 'RB', x: -0.18, z: 0.80 },
      { slotIndex: 9, position: 'FWD', subPosition: 'ST', x: 0.44, z: -0.28 },
      { slotIndex: 10, position: 'FWD', subPosition: 'ST', x: 0.44, z: 0.28 },
    ],
  },
  '5-3-2': {
    label: '5-3-2 Counter',
    description: 'Rock-solid five-man back line springing rapid counters.',
    slots: [
      { slotIndex: 0, position: 'GK', subPosition: 'GK', x: -0.92, z: 0 },
      { slotIndex: 1, position: 'DEF', subPosition: 'LB', x: -0.58, z: -0.80 },
      { slotIndex: 2, position: 'DEF', subPosition: 'CB', x: -0.68, z: -0.42 },
      { slotIndex: 3, position: 'DEF', subPosition: 'CB', x: -0.72, z: 0 },
      { slotIndex: 4, position: 'DEF', subPosition: 'CB', x: -0.68, z: 0.42 },
      { slotIndex: 5, position: 'DEF', subPosition: 'RB', x: -0.58, z: 0.80 },
      { slotIndex: 6, position: 'MID', subPosition: 'CM', x: -0.24, z: -0.40 },
      { slotIndex: 7, position: 'MID', subPosition: 'CDM', x: -0.30, z: 0 },
      { slotIndex: 8, position: 'MID', subPosition: 'CM', x: -0.24, z: 0.40 },
      { slotIndex: 9, position: 'FWD', subPosition: 'ST', x: 0.42, z: -0.28 },
      { slotIndex: 10, position: 'FWD', subPosition: 'ST', x: 0.42, z: 0.28 },
    ],
  },
  '4-1-2-1-2': {
    label: '4-1-2-1-2 Diamond',
    description: 'Narrow central diamond maximizing quick tiki-taka triangles.',
    slots: [
      { slotIndex: 0, position: 'GK', subPosition: 'GK', x: -0.92, z: 0 },
      { slotIndex: 1, position: 'DEF', subPosition: 'LB', x: -0.62, z: -0.72 },
      { slotIndex: 2, position: 'DEF', subPosition: 'CB', x: -0.68, z: -0.25 },
      { slotIndex: 3, position: 'DEF', subPosition: 'CB', x: -0.68, z: 0.25 },
      { slotIndex: 4, position: 'DEF', subPosition: 'RB', x: -0.62, z: 0.72 },
      { slotIndex: 5, position: 'MID', subPosition: 'CDM', x: -0.38, z: 0 },
      { slotIndex: 6, position: 'MID', subPosition: 'CM', x: -0.14, z: -0.42 },
      { slotIndex: 7, position: 'MID', subPosition: 'CM', x: -0.14, z: 0.42 },
      { slotIndex: 8, position: 'MID', subPosition: 'CAM', x: 0.14, z: 0 },
      { slotIndex: 9, position: 'FWD', subPosition: 'ST', x: 0.46, z: -0.26 },
      { slotIndex: 10, position: 'FWD', subPosition: 'ST', x: 0.46, z: 0.26 },
    ],
  },
};

export const FORMATION_LIST: FormationId[] = ['4-3-3', '4-4-2', '4-2-3-1', '3-5-2', '5-3-2', '4-1-2-1-2'];

export function getPositionPenalty(playerPos: Position, slotPos: Position): number {
  if (playerPos === slotPos) return 0;
  if (playerPos === 'GK' || slotPos === 'GK') return -18;
  const diff = Math.abs(posIndex(playerPos) - posIndex(slotPos));
  return diff === 1 ? -5 : -10;
}

function posIndex(p: Position): number {
  return p === 'DEF' ? 0 : p === 'MID' ? 1 : 2;
}

export function calculateTeamChemistry(startingPlayers: PlayerData[], formation: FormationId): {
  chemistry: number; // 0-100
  effectiveOvr: number;
  slotRatings: number[];
} {
  const slots = FORMATIONS[formation].slots;
  let totalChem = 0;
  let totalOvr = 0;
  const slotRatings: number[] = [];

  for (let i = 0; i < Math.min(startingPlayers.length, 11); i++) {
    const p = startingPlayers[i];
    const slot = slots[i];
    const penalty = getPositionPenalty(p.position, slot.position);
    const subBonus = p.subPosition === slot.subPosition ? 2 : 0;
    const chem = Math.max(25, Math.min(100, 92 + penalty * 3 + subBonus * 4));
    totalChem += chem;
    const eff = Math.max(40, Math.min(99, p.ovr + penalty + (p.morale >= 75 ? 1 : 0)));
    slotRatings.push(eff);
    totalOvr += eff;
  }

  const count = Math.max(1, Math.min(startingPlayers.length, 11));
  return {
    chemistry: Math.round(totalChem / count),
    effectiveOvr: Math.round(totalOvr / count),
    slotRatings,
  };
}
