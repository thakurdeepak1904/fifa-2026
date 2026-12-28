import * as THREE from 'three';
import { StadiumData } from '../game/types';
import { PITCH } from '../game/constants';

export function createPitchTexture(stadium: StadiumData): THREE.CanvasTexture {
  const w = 2048;
  const h = 1360;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Total texture covers pitch + apron: 117m x 78m
  const totalW = 117;
  const totalH = 78;
  const padX = (totalW - PITCH.LENGTH) / 2; // 6m
  const padZ = (totalH - PITCH.WIDTH) / 2; // 5m
  const toX = (px: number) => ((px + PITCH.HALF_LENGTH + padX) / totalW) * w;
  const toY = (pz: number) => ((pz + PITCH.HALF_WIDTH + padZ) / totalH) * h;
  const scaleX = w / totalW;
  const scaleY = h / totalH;

  // Surround apron
  ctx.fillStyle = '#154e28';
  ctx.fillRect(0, 0, w, h);

  // Mowed grass stripes across pitch (18 stripes)
  const stripeCount = 18;
  const stripeW = PITCH.LENGTH / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    ctx.fillStyle = i % 2 === 0 ? stadium.turfPrimary : stadium.turfSecondary;
    ctx.fillRect(toX(-PITCH.HALF_LENGTH + i * stripeW), toY(-PITCH.HALF_WIDTH), stripeW * scaleX + 1, PITCH.WIDTH * scaleY);
  }

  // Subtle turf grass grain
  ctx.fillStyle = 'rgba(255,255,255,0.03)';
  for (let i = 0; i < 4000; i++) {
    const gx = ((i * 7919) % w);
    const gy = ((i * 6271) % h);
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Crisp subtle technical area border
  ctx.strokeStyle = 'rgba(245,248,245,0.22)';
  ctx.lineWidth = 3;
  ctx.strokeRect(toX(-PITCH.HALF_LENGTH - 3), toY(-PITCH.HALF_WIDTH - 2.5), (PITCH.LENGTH + 6) * scaleX, (PITCH.WIDTH + 5) * scaleY);

  // Chalk lines
  ctx.strokeStyle = 'rgba(246, 249, 250, 0.92)';
  ctx.lineWidth = 5;

  // Touchlines & goal lines
  ctx.strokeRect(toX(-PITCH.HALF_LENGTH), toY(-PITCH.HALF_WIDTH), PITCH.LENGTH * scaleX, PITCH.WIDTH * scaleY);

  // Halfway line
  ctx.beginPath();
  ctx.moveTo(toX(0), toY(-PITCH.HALF_WIDTH));
  ctx.lineTo(toX(0), toY(PITCH.HALF_WIDTH));
  ctx.stroke();

  // Center circle
  ctx.beginPath();
  ctx.ellipse(toX(0), toY(0), PITCH.CENTER_CIRCLE_RADIUS * scaleX, PITCH.CENTER_CIRCLE_RADIUS * scaleY, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Center spot
  ctx.fillStyle = '#f6f9fa';
  ctx.beginPath();
  ctx.arc(toX(0), toY(0), 6, 0, Math.PI * 2);
  ctx.fill();

  // Both penalty areas, 6-yard boxes, spots, arcs
  for (const sign of [-1, 1]) {
    const gx = sign * PITCH.HALF_LENGTH;
    const penX = sign === -1 ? gx : gx - PITCH.PENALTY_BOX_DEPTH;
    const sixX = sign === -1 ? gx : gx - PITCH.SIX_YARD_DEPTH;

    ctx.strokeRect(toX(penX), toY(-PITCH.PENALTY_BOX_HALF_WIDTH), PITCH.PENALTY_BOX_DEPTH * scaleX, PITCH.PENALTY_BOX_HALF_WIDTH * 2 * scaleY);
    ctx.strokeRect(toX(sixX), toY(-PITCH.SIX_YARD_HALF_WIDTH), PITCH.SIX_YARD_DEPTH * scaleX, PITCH.SIX_YARD_HALF_WIDTH * 2 * scaleY);

    const spotX = gx - sign * PITCH.PENALTY_SPOT_DIST;
    ctx.fillStyle = '#f6f9fa';
    ctx.beginPath();
    ctx.arc(toX(spotX), toY(0), 5, 0, Math.PI * 2);
    ctx.fill();

    // Penalty arc (D)
    const arcHalf = Math.acos(5.5 / 9.15);
    ctx.beginPath();
    if (sign === -1) {
      ctx.ellipse(toX(spotX), toY(0), 9.15 * scaleX, 9.15 * scaleY, 0, -arcHalf, arcHalf);
    } else {
      ctx.ellipse(toX(spotX), toY(0), 9.15 * scaleX, 9.15 * scaleY, 0, Math.PI - arcHalf, Math.PI + arcHalf);
    }
    ctx.stroke();
  }

  // Corner arcs
  const cr = 1.6 * scaleX;
  const corners: Array<[number, number, number, number]> = [
    [toX(-PITCH.HALF_LENGTH), toY(-PITCH.HALF_WIDTH), 0, Math.PI / 2],
    [toX(PITCH.HALF_LENGTH), toY(-PITCH.HALF_WIDTH), Math.PI / 2, Math.PI],
    [toX(PITCH.HALF_LENGTH), toY(PITCH.HALF_WIDTH), Math.PI, Math.PI * 1.5],
    [toX(-PITCH.HALF_LENGTH), toY(PITCH.HALF_WIDTH), Math.PI * 1.5, Math.PI * 2],
  ];
  for (const [cx, cy, a0, a1] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, cr, a0, a1);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createBallTexture(): THREE.CanvasTexture {
  const s = 512;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f5f7f9';
  ctx.fillRect(0, 0, s, s);

  // Geometric modern championship panels
  const colors = ['#122234', '#d9b35f', '#12b86a'];
  for (let i = 0; i < 6; i++) {
    const x = (i / 6) * s + 42;
    const y = (i % 2 === 0 ? 0.34 : 0.66) * s;
    ctx.fillStyle = colors[i % colors.length];
    ctx.beginPath();
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
      const px = x + Math.cos(a) * 44;
      const py = y + Math.sin(a) * 44;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(20,24,30,0.35)';
  ctx.lineWidth = 5;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(0, (i + 0.5) * (s / 4));
    ctx.bezierCurveTo(s * 0.33, i * 110, s * 0.66, (i + 1) * 110, s, (i + 0.5) * (s / 4));
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createNetTexture(): THREE.CanvasTexture {
  const s = 128;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, s, s);
  ctx.strokeStyle = 'rgba(240, 244, 248, 0.72)';
  ctx.lineWidth = 3;
  const step = 21;
  for (let i = 0; i <= s; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, s);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(s, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  return tex;
}

export function createCrowdTexture(stadium: StadiumData): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = stadium.seatPrimary;
  ctx.fillRect(0, 0, w, h);

  const palette = ['#f4f5f7', '#d9b35f', '#e23d46', '#12b86a', '#3b82f6', '#26323f', '#cbd5e1', '#e07a3a'];
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let row = 0; row < 24; row++) {
    const y = row * (h / 24);
    ctx.fillStyle = row % 2 === 0 ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.03)';
    ctx.fillRect(0, y, w, 4);
    for (let col = 0; col < 140; col++) {
      // Concrete aisle gaps
      if (col % 18 === 0) continue;
      if (rand() < 0.08) continue;
      const x = col * (w / 140);
      ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
      ctx.globalAlpha = 0.78 + rand() * 0.22;
      ctx.fillRect(x + 1, y + 2, 5, 7);
    }
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createAdBoardTexture(stadium: StadiumData): THREE.CanvasTexture {
  const w = 1024;
  const h = 96;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0c1520';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = stadium.ribbonColor;
  ctx.fillRect(0, 0, w, 6);
  ctx.fillRect(0, h - 6, w, 6);

  const banners = ['FIFA 2026', 'NORTH AMERICA', stadium.name.toUpperCase(), 'WORLD CHAMPIONSHIP', 'PLAY BEAUTIFUL'];
  ctx.font = 'bold 34px sans-serif';
  ctx.textBaseline = 'middle';
  let x = 24;
  banners.forEach((text, i) => {
    ctx.fillStyle = i % 2 === 0 ? '#f5f7f8' : stadium.ribbonColor;
    ctx.fillText(text, x, h / 2 + 2);
    x += ctx.measureText(text).width + 64;
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
