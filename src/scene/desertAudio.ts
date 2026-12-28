/**
 * Minimal procedural desert dusk wind soundscape (100% Web Audio API, zero external assets).
 * Generates soft, slow-breathing filtered air across open sand dunes.
 */
export class DesertWindAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private lpFilter: BiquadFilterNode | null = null;
  private bpFilter: BiquadFilterNode | null = null;
  private bpGain: GainNode | null = null;
  private lfoOsc: OscillatorNode | null = null;
  private lfoOsc2: OscillatorNode | null = null;
  private stepBuffer: AudioBuffer | null = null;
  private active = false;

  private ensureContext(): void {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const bufferSize = ctx.sampleRate * 4;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);

    // Smooth brown/pink blend noise for natural wide desert wind
    let lastOut = 0;
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      data[i] = (b0 + b1 + b2 + lastOut * 2.2) * 0.55;
    }

    // Soft granular sand crunch buffer for footsteps (~0.24s)
    const stepLen = Math.floor(ctx.sampleRate * 0.24);
    const stepBuffer = ctx.createBuffer(1, stepLen, ctx.sampleRate);
    const sData = stepBuffer.getChannelData(0);
    for (let i = 0; i < stepLen; i++) {
      const t = i / stepLen;
      const env = Math.sin(Math.pow(t, 0.55) * Math.PI) * Math.pow(1 - t, 1.3);
      sData[i] = (Math.random() * 2 - 1) * env;
    }
    this.stepBuffer = stepBuffer;

    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;

    // Primary low sweeping rush
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    lp.Q.value = 0.65;

    // Subtle whistling dune crest harmonic band
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520;
    bp.Q.value = 2.4;

    const bpGain = ctx.createGain();
    bpGain.gain.value = 0.14;

    const lfo1 = ctx.createOscillator();
    lfo1.type = 'sine';
    lfo1.frequency.value = 0.075;
    const lfo1Gain = ctx.createGain();
    lfo1Gain.gain.value = 165;
    lfo1.connect(lfo1Gain);
    lfo1Gain.connect(lp.frequency);

    const lfo2 = ctx.createOscillator();
    lfo2.type = 'sine';
    lfo2.frequency.value = 0.11;
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = 180;
    lfo2.connect(lfo2Gain);
    lfo2Gain.connect(bp.frequency);

    const master = ctx.createGain();
    master.gain.value = 0.0;

    src.connect(lp);
    lp.connect(master);
    src.connect(bp);
    bp.connect(bpGain);
    bpGain.connect(master);
    master.connect(ctx.destination);

    src.start();
    lfo1.start();
    lfo2.start();

    this.ctx = ctx;
    this.masterGain = master;
    this.lpFilter = lp;
    this.bpFilter = bp;
    this.bpGain = bpGain;
    this.lfoOsc = lfo1;
    this.lfoOsc2 = lfo2;
  }

  public setWind(speed: number, gust: number): void {
    if (!this.active || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const clampedSpeed = Math.max(0.2, Math.min(2.0, speed));
    const clampedGust = Math.max(0, Math.min(1, gust));
    const targetGain = 0.28 + clampedSpeed * 0.16 + clampedGust * 0.12;
    this.masterGain.gain.setTargetAtTime(targetGain, now, 0.45);
    this.lpFilter?.frequency.setTargetAtTime(240 + clampedSpeed * 185, now, 0.55);
    this.bpFilter?.frequency.setTargetAtTime(420 + clampedGust * 260, now, 0.6);
    this.bpGain?.gain.setTargetAtTime(0.08 + clampedGust * 0.14, now, 0.55);
  }

  public playFootstep(intensity = 0.7): void {
    if (!this.active || !this.ctx || !this.stepBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.stepBuffer;
    src.playbackRate.value = 0.86 + Math.random() * 0.28;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 540 + Math.random() * 240 + intensity * 180;
    filter.Q.value = 0.9;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.06 + intensity * 0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
    src.start(now);
  }

  public setEnabled(enabled: boolean): boolean {
    this.active = enabled;
    if (enabled) {
      this.ensureContext();
      if (this.ctx && this.masterGain) {
        if (this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.42, now, 0.45);
      }
    } else if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(0.0, now, 0.3);
    }
    return this.active;
  }

  public dispose(): void {
    try {
      this.lfoOsc?.stop();
      this.lfoOsc2?.stop();
      this.ctx?.close().catch(() => {});
    } catch {
      // Ignore already-closed audio context errors
    }
    this.ctx = null;
    this.masterGain = null;
    this.stepBuffer = null;
  }
}
