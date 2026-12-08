/**
 * 零外部音频依赖的 Web Audio API 环境音合成器
 * 提供柔和书房雨声（滤波粉红噪声）、森林溪流、深空温暖和弦三种真实可听氛围音
 */

export const AMBIENT_TRACKS = [
  { id: 'rain', name: '雨夜书房 · 柔和雨声' },
  { id: 'stream', name: '清晨溪谷 · 自然白噪' },
  { id: 'pad', name: '流光冥想 · 温暖合成器' },
];

class AmbientAudioEngine {
  constructor() {
    this.ctx = null;
    this.nodes = [];
    this.masterGain = null;
    this.isPlaying = false;
    this.currentTrack = 'rain';
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    return this.ctx;
  }

  stopNodes() {
    this.nodes.forEach((n) => {
      try {
        if (n.stop) n.stop();
        if (n.disconnect) n.disconnect();
      } catch {
        // ignore cleanup error
      }
    });
    this.nodes = [];
  }

  start(trackId = this.currentTrack) {
    this.currentTrack = trackId;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.stopNodes();

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.001, ctx.currentTime);
    master.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.8);
    master.connect(ctx.destination);
    this.masterGain = master;
    this.nodes.push(master);

    if (trackId === 'pad') {
      // Soft warm ambient chord (Fmaj9 voicings)
      const freqs = [174.61, 220.0, 261.63, 329.63];
      freqs.forEach((f) => {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = f;
        filter.type = 'lowpass';
        filter.frequency.value = 600;
        g.gain.value = 0.18;
        osc.connect(filter);
        filter.connect(g);
        g.connect(master);
        osc.start();
        this.nodes.push(osc, filter, g);
      });
    } else {
      // Filtered pink/brownian noise for soothing rain or stream
      const bufferSize = ctx.sampleRate * 3;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0.0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = data[i];
        data[i] *= 3.2;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = trackId === 'rain' ? 'lowpass' : 'bandpass';
      filter.frequency.value = trackId === 'rain' ? 520 : 880;
      filter.Q.value = trackId === 'rain' ? 0.7 : 0.5;

      noise.connect(filter);
      filter.connect(master);
      noise.start();
      this.nodes.push(noise, filter);
    }

    this.isPlaying = true;
  }

  stop() {
    if (!this.ctx || !this.masterGain) {
      this.isPlaying = false;
      return;
    }
    try {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(Math.max(this.masterGain.gain.value, 0.002), now);
      this.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
      setTimeout(() => {
        if (!this.isPlaying) this.stopNodes();
      }, 380);
    } catch {
      this.stopNodes();
    }
    this.isPlaying = false;
  }
}

export const ambientEngine = new AmbientAudioEngine();
