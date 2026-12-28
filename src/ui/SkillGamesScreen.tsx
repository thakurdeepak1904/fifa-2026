import React, { useEffect, useRef, useState } from 'react';
import { Target, RotateCcw, Play } from 'lucide-react';
import { SkillGameScores, SkillGameType } from '../game/types';

interface SkillGamesScreenProps {
  highScores: SkillGameScores;
  onUpdateHighScore: (mode: Exclude<SkillGameType, 'practice'>, score: number) => void;
}

export const SkillGamesScreen: React.FC<SkillGamesScreenProps> = ({ highScores, onUpdateHighScore }) => {
  const [mode, setMode] = useState<SkillGameType>('shooting');
  const [running, setRunning] = useState(false);
  const [score, setScore] = useState(0);
  const [timeLeft, setTimeLeft] = useState(30);
  const [power, setPower] = useState(0.5);
  const [curve, setCurve] = useState(0);
  const [statusMsg, setStatusMsg] = useState('Click Start Drill and strike the targets!');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stateRef = useRef({
    ballX: 400,
    ballY: 360,
    vx: 0,
    vy: 0,
    spin: 0,
    active: false,
    targets: [
      { x: 255, y: 120, r: 22, pts: 300, hit: false },
      { x: 545, y: 120, r: 22, pts: 300, hit: false },
      { x: 400, y: 155, r: 26, pts: 150, hit: false },
    ],
    keeperX: 400,
    keeperDir: 1,
    wallX: 400,
    score: 0,
    streak: 0,
    touched: null as null | { x: number; y: number; r: number; pts: number; hit: boolean },
    savedAt: null as null | boolean,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    let last = performance.now();

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = stateRef.current;

      // Move keeper
      st.keeperX += st.keeperDir * (mode === 'rondo' ? 160 : 105) * dt;
      if (st.keeperX < 255 || st.keeperX > 545) st.keeperDir *= -1;

      // Update ball flight
      if (st.active) {
        st.vx += st.spin * 180 * dt;
        st.ballX += st.vx * dt;
        st.ballY += st.vy * dt;

        // Check wall hit in free kick mode
        if (mode === 'freekick' && st.ballY > 235 && st.ballY < 268 && Math.abs(st.ballX - st.wallX) < 58) {
          st.active = false;
          setStatusMsg('Blocked by the wall! Try curving around it.');
          st.ballX = 400; st.ballY = 360; st.vx = 0; st.vy = 0;
          st.streak = 0;
          st.touched = null;
          st.savedAt = null;
        }

        // Track the first target the ball passes through (swept, every frame)
        if (st.active && !st.touched && (mode === 'shooting' || mode === 'freekick')) {
          st.touched = st.targets.find((tg) => !tg.hit && Math.hypot(st.ballX - tg.x, st.ballY - tg.y) <= tg.r + 14) || null;
        }
        // Check target / goal line
        if (st.active && st.savedAt === null && st.ballY <= 170) {
          st.savedAt = Math.abs(st.ballX - st.keeperX) < 28; // keeper / defender line
        }
        if (st.active && st.ballY <= 100) {
          const touched = st.touched;
          st.touched = null;
          const hitPts = touched ? touched.pts : 0;
          const insideGoal = st.ballX > 220 && st.ballX < 580;
          const saved = st.savedAt === true;
          st.savedAt = null;
          if (hitPts > 0 && !saved) {
            touched!.hit = true;
            st.streak += 1;
            st.score += hitPts + (st.streak - 1) * 50;
            setScore(st.score);
            setStatusMsg(`BULLSEYE! +${hitPts} pts (Streak x${st.streak})`);
            if (st.targets.every((t) => t.hit)) {
              st.targets.forEach((t) => { t.hit = false; });
            }
          } else if (insideGoal && !saved) {
            const pts = mode === 'rondo' ? 120 : 100;
            st.streak += 1;
            st.score += pts;
            setScore(st.score);
            setStatusMsg(mode === 'rondo' ? `Clean pass completed! +${pts}` : `Goal scored! +${pts} pts`);
          } else if (saved) {
            st.streak = 0;
            setStatusMsg(mode === 'rondo' ? 'Intercepted by the defender!' : 'Keeper saved it! Aim for the corners.');
          } else {
            st.streak = 0;
            setStatusMsg('Off target! Adjust aim and curve.');
          }
          st.active = false;
          st.ballX = 400;
          st.ballY = 360;
          st.vx = 0;
          st.vy = 0;
        }
      }

      // Render pitch
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#14582e';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#1b7339' : '#166130';
        ctx.fillRect(0, i * (h / 8), w, h / 8);
      }
      // Penalty box lines
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 3;
      ctx.strokeRect(120, 140, 560, 260);
      // Goal frame
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(220, 82, 360, 86);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 6;
      ctx.strokeRect(220, 82, 360, 86);

      // Targets
      if (mode === 'shooting' || mode === 'freekick') {
        for (const tg of st.targets) {
          ctx.beginPath();
          ctx.arc(tg.x, tg.y, tg.r, 0, Math.PI * 2);
          ctx.fillStyle = tg.hit ? 'rgba(18,184,106,0.35)' : 'rgba(217,179,95,0.82)';
          ctx.fill();
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#0b1116';
          ctx.font = 'bold 12px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(String(tg.pts), tg.x, tg.y + 4);
        }
      }

      // Free kick wall
      if (mode === 'freekick') {
        ctx.fillStyle = '#e23d46';
        for (let i = -2; i <= 2; i++) {
          ctx.fillRect(st.wallX + i * 24 - 9, 238, 18, 28);
        }
      }

      // Keeper / Rondo Defender
      ctx.fillStyle = mode === 'rondo' ? '#e23d46' : '#0f172a';
      ctx.fillRect(st.keeperX - 24, 150, 48, 20);
      ctx.strokeStyle = '#d9b35f';
      ctx.lineWidth = 2;
      ctx.strokeRect(st.keeperX - 24, 150, 48, 20);

      // Ball
      ctx.beginPath();
      ctx.arc(st.ballX, st.ballY, 12, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#0b1116';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Spot hint
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Click anywhere on the goal to shoot / pass!', w / 2, h - 18);

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [mode]);

  const onUpdateRef = useRef(onUpdateHighScore);
  useEffect(() => { onUpdateRef.current = onUpdateHighScore; }, [onUpdateHighScore]);

  useEffect(() => {
    if (!running || mode === 'practice') return;
    const timer = window.setInterval(() => setTimeLeft((prev) => Math.max(0, prev - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [running, mode]);

  useEffect(() => {
    if (!running || mode === 'practice' || timeLeft > 0) return;
    const st = stateRef.current;
    st.active = false; st.ballX = 400; st.ballY = 360; st.vx = 0; st.vy = 0;
    st.touched = null; st.savedAt = null;
    setRunning(false);
    onUpdateRef.current(mode, st.score);
    setStatusMsg(`Drill Complete! Final Score: ${st.score}`);
  }, [timeLeft, running, mode]);

  const startDrill = (m: SkillGameType) => {
    setMode(m);
    stateRef.current.score = 0;
    stateRef.current.streak = 0;
    stateRef.current.active = false;
    stateRef.current.ballX = 400;
    stateRef.current.ballY = 360;
    stateRef.current.vx = 0;
    stateRef.current.vy = 0;
    stateRef.current.touched = null;
    stateRef.current.savedAt = null;
    stateRef.current.targets.forEach((t) => { t.hit = false; });
    setScore(0);
    setTimeLeft(30);
    setRunning(true);
    setStatusMsg(`Live ${m.toUpperCase()} drill — click on the goal to kick!`);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!running && mode !== 'practice') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = ((e.clientX - rect.left) / rect.width) * 800;
    const clickY = ((e.clientY - rect.top) / rect.height) * 420;
    const st = stateRef.current;
    if (st.active) return;

    const dx = clickX - st.ballX;
    const dy = Math.min(-40, clickY - st.ballY);
    const len = Math.hypot(dx, dy) || 1;
    const spd = 420 + power * 260;
    st.vx = (dx / len) * spd;
    st.vy = (dy / len) * spd;
    st.spin = curve;
    st.active = true;
  };

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Skill Games & Practice Arena</h1>
          <div className="section-subtitle">Sharpen shooting targets, curling free kicks over the wall, and passing precision</div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          {(['practice', 'shooting', 'freekick', 'rondo'] as const).map((m) => (
            <button key={m} className={`btn ${mode === m ? 'btn-gold' : ''}`} onClick={() => startDrill(m)}>
              <Target size={14} /> {m === 'practice' ? 'Practice' : m === 'shooting' ? 'Targets' : m === 'freekick' ? 'Free Kicks' : 'Rondo'}
            </button>
          ))}
        </div>
      </div>

      <div className="grid-2" style={{ gridTemplateColumns: 'minmax(0, 1.6fr) 290px' }}>
        <div className="panel" style={{ padding: 14 }}>
          <canvas
            ref={canvasRef}
            width={800}
            height={420}
            style={{ width: '100%', height: 'auto', borderRadius: 8, cursor: 'crosshair', display: 'block' }}
            onClick={handleCanvasClick}
            data-testid="skill-canvas"
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, flexWrap: 'wrap', gap: 10 }}>
            <span style={{ fontSize: 13.5, color: 'var(--gold)', fontWeight: 600 }}>{statusMsg}</span>
            <button id="btn-start-drill" className="btn btn-primary" onClick={() => startDrill(mode)}>
              {running ? <><RotateCcw size={14} /> Restart</> : <><Play size={14} /> Start Drill</>}
            </button>
          </div>
        </div>

        <div className="panel">
          <div className="stat-strip" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 0, marginBottom: 16 }}>
            <div className="stat-cell"><div className="stat-val" style={{ color: 'var(--emerald)' }}>{score}</div><div className="stat-lbl">Score</div></div>
            <div className="stat-cell"><div className="stat-val" style={{ color: 'var(--gold)' }}>{mode === 'practice' ? '∞' : `${timeLeft}s`}</div><div className="stat-lbl">Clock</div></div>
          </div>

          <div className="field">
            <label>Shot Power ({Math.round(power * 100)}%)</label>
            <input type="range" min={0.2} max={1} step={0.05} value={power} onChange={(e) => setPower(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>Curve / Spin ({curve > 0 ? `+${curve.toFixed(1)}` : curve.toFixed(1)})</label>
            <input type="range" min={-2} max={2} step={0.1} value={curve} onChange={(e) => setCurve(Number(e.target.value))} />
          </div>

          <h3 style={{ fontSize: 18, color: 'var(--gold)', margin: '18px 0 8px' }}>Personal Best Records</h3>
          <table className="data-table">
            <tbody>
              <tr><td>Shooting Targets</td><td><strong>{highScores.shooting}</strong></td></tr>
              <tr><td>Free Kick Wall</td><td><strong>{highScores.freekick}</strong></td></tr>
              <tr><td>Passing Rondo</td><td><strong>{highScores.rondo}</strong></td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
