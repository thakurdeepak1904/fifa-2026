import { AudioEvent, GameSettings } from '../game/types';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private crowdGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private crowdRunning = false;
  private crowdSrc: AudioBufferSourceNode | null = null;
  private settings: GameSettings | null = null;

  public applySettings(settings: GameSettings): void {
    this.settings = settings;
    if (!this.ctx || !this.masterGain || !this.crowdGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const master = settings.muted ? 0 : Math.max(0, Math.min(1, settings.masterVolume / 100));
    this.masterGain.gain.setTargetAtTime(master, now, 0.04);
    this.crowdGain.gain.setTargetAtTime(Math.max(0, Math.min(1, settings.crowdVolume / 100)) * 0.22, now, 0.08);
    this.sfxGain.gain.setTargetAtTime(Math.max(0, Math.min(1, settings.sfxVolume / 100)) * 0.85, now, 0.04);
  }

  public init(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.crowdGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      this.crowdGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      if (this.settings) this.applySettings(this.settings);
    } catch {
      // Close a context that was created before the failure so it is not orphaned
      // (browsers cap the number of live AudioContexts).
      const ctx = this.ctx as AudioContext | null;
      if (ctx) {
        try {
          void ctx.close().catch(() => {});
        } catch {
          /* ignore */
        }
      }
      this.ctx = null;
      this.masterGain = null;
      this.crowdGain = null;
      this.sfxGain = null;
    }
  }

  public startCrowdAmbience(): void {
    this.init();
    if (!this.ctx || !this.crowdGain || this.crowdRunning) return;
    try {
      const sr = this.ctx.sampleRate;
      const len = sr * 2;
      const buf = this.ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.04 * white) / 1.04;
        lastOut = data[i];
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 520;
      filter.Q.value = 0.65;

      src.connect(filter);
      filter.connect(this.crowdGain);
      src.start();
      this.crowdSrc = src;
      this.crowdRunning = true;
    } catch {
      // ignore audio failures in restricted environments
    }
  }

  /** Stop the looping stadium crowd (called when the match screen unmounts). */
  public stopCrowd(): void {
    const src = this.crowdSrc;
    this.crowdSrc = null;
    this.crowdRunning = false;
    if (!src) return;
    try {
      src.stop();
    } catch {
      /* already stopped */
    }
    try {
      src.disconnect();
    } catch {
      /* ignore */
    }
  }

  public playEvents(events: AudioEvent[]): void {
    if (!events.length) return;
    this.init();
    if (!this.ctx || !this.sfxGain || this.settings?.muted) return;
    for (const ev of events) {
      this.playOne(ev.type, ev.intensity);
    }
  }

  public playUiClick(): void {
    this.init();
    if (!this.ctx || !this.sfxGain || this.settings?.muted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.05);
      g.gain.setValueAtTime(0.08, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.065);
    } catch {
      // ignore audio failures (callers navigate right after this)
    }
  }

  public playTrophyFanfare(): void {
    this.init();
    if (!this.ctx || !this.sfxGain || this.settings?.muted) return;
    try {
      const notes = [392, 523.25, 659.25, 783.99];
      const now = this.ctx.currentTime;
      notes.forEach((freq, idx) => {
        if (!this.ctx || !this.sfxGain) return;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sawtooth';
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 1400;
        const t = now + idx * 0.14;
        osc.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.11, t + 0.05);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.85);
        osc.connect(filter);
        filter.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.9);
      });
    } catch {
      // ignore audio failures
    }
  }

  private playOne(type: AudioEvent['type'], intensity: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const v = Math.max(0.1, Math.min(1, intensity));

    try {
      switch (type) {
        case 'kick':
        case 'pass': {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'sine';
          const base = type === 'kick' ? 145 : 190;
          osc.frequency.setValueAtTime(base, now);
          osc.frequency.exponentialRampToValueAtTime(42, now + 0.1);
          g.gain.setValueAtTime(v * (type === 'kick' ? 0.42 : 0.24), now);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
          osc.connect(g);
          g.connect(this.sfxGain);
          osc.start(now);
          osc.stop(now + 0.12);
          break;
        }
        case 'whistle-short':
        case 'whistle-long':
        case 'whistle-goal': {
          const dur = type === 'whistle-long' ? 0.65 : type === 'whistle-goal' ? 0.45 : 0.19;
          const osc = this.ctx.createOscillator();
          const lfo = this.ctx.createOscillator();
          const lfoGain = this.ctx.createGain();
          const g = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(2850, now);
          lfo.frequency.value = 34;
          lfoGain.gain.value = 140;
          lfo.connect(lfoGain);
          lfoGain.connect(osc.frequency);
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(0.14 * v, now + 0.02);
          g.gain.setValueAtTime(0.13 * v, now + dur - 0.04);
          g.gain.exponentialRampToValueAtTime(0.001, now + dur);
          osc.connect(g);
          g.connect(this.sfxGain);
          osc.start(now);
          lfo.start(now);
          osc.stop(now + dur + 0.02);
          lfo.stop(now + dur + 0.02);
          break;
        }
        case 'post-hit': {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'square';
          osc.frequency.setValueAtTime(760, now);
          osc.frequency.exponentialRampToValueAtTime(320, now + 0.25);
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 980;
          g.gain.setValueAtTime(0.32 * v, now);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
          osc.connect(bp);
          bp.connect(g);
          g.connect(this.sfxGain);
          osc.start(now);
          osc.stop(now + 0.36);
          break;
        }
        case 'goal-roar':
        case 'crowd-ooh': {
          const dur = type === 'goal-roar' ? 2.4 : 0.9;
          const len = Math.floor(this.ctx.sampleRate * dur);
          const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
          const data = buf.getChannelData(0);
          for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
          const src = this.ctx.createBufferSource();
          src.buffer = buf;
          const filter = this.ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(type === 'goal-roar' ? 880 : 620, now);
          filter.Q.value = 0.7;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.01, now);
          g.gain.linearRampToValueAtTime((type === 'goal-roar' ? 0.34 : 0.16) * v, now + 0.14);
          g.gain.exponentialRampToValueAtTime(0.001, now + dur);
          src.connect(filter);
          filter.connect(g);
          g.connect(this.sfxGain);
          src.start(now);
          break;
        }
        case 'net-swish':
        case 'tackle':
        case 'save': {
          const dur = type === 'net-swish' ? 0.28 : 0.14;
          const len = Math.floor(this.ctx.sampleRate * dur);
          const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
          const data = buf.getChannelData(0);
          for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
          const src = this.ctx.createBufferSource();
          src.buffer = buf;
          const filter = this.ctx.createBiquadFilter();
          filter.type = type === 'save' ? 'lowpass' : 'bandpass';
          filter.frequency.value = type === 'net-swish' ? 2400 : type === 'tackle' ? 950 : 600;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.2 * v, now);
          g.gain.exponentialRampToValueAtTime(0.001, now + dur);
          src.connect(filter);
          filter.connect(g);
          g.connect(this.sfxGain);
          src.start(now);
          break;
        }
        case 'card': {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(220, now);
          osc.frequency.linearRampToValueAtTime(165, now + 0.22);
          g.gain.setValueAtTime(0.12 * v, now);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
          osc.connect(g);
          g.connect(this.sfxGain);
          osc.start(now);
          osc.stop(now + 0.27);
          break;
        }
      }
    } catch {
      // safe fallback
    }
  }
}

export const soundEngine = new SoundEngine();
