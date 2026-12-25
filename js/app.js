/* ==========================================================================
   Tony Chen - The Grand Octave
   Grand vs. Jazz Web Audio Piano, 3 Signature Song Snippets & Dual Layouts
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     1. Polyphonic Grand & Jazz Club Piano Synthesizer
     ------------------------------------------------------------------------ */
  class PianoEngine {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.compressor = null;
      this.convolver = null;
      this.dryGain = null;
      this.wetGain = null;
      this.noiseBuffer = null;

      this.muted = false;
      this.sustain = true;
      this.momentaryPedal = false;
      this.voicing = 'grand'; // 'grand' | 'jazz'
    }

    init() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') {
          this.ctx.resume();
        }
        return;
      }

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-16, this.ctx.currentTime);
      this.compressor.knee.setValueAtTime(18, this.ctx.currentTime);
      this.compressor.ratio.setValueAtTime(4, this.ctx.currentTime);
      this.compressor.attack.setValueAtTime(0.003, this.ctx.currentTime);
      this.compressor.release.setValueAtTime(0.22, this.ctx.currentTime);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.82, this.ctx.currentTime);

      this.dryGain = this.ctx.createGain();
      this.wetGain = this.ctx.createGain();
      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = this.createImpulseResponse(2.05, 2.75);

      this.updateMix();

      this.dryGain.connect(this.compressor);
      this.convolver.connect(this.wetGain);
      this.wetGain.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createHammerNoiseBuffer();
    }

    get isSustaining() {
      return this.sustain || this.momentaryPedal;
    }

    updateMix() {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const wet = this.voicing === 'jazz'
        ? (this.isSustaining ? 0.26 : 0.14)
        : (this.isSustaining ? 0.31 : 0.16);
      this.dryGain.gain.setTargetAtTime(0.86, now, 0.03);
      this.wetGain.gain.setTargetAtTime(wet, now, 0.03);
    }

    createImpulseResponse(durationSec, decayRate) {
      const rate = this.ctx.sampleRate;
      const length = Math.floor(rate * durationSec);
      const impulse = this.ctx.createBuffer(2, length, rate);

      for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        let prev = 0;
        for (let i = 0; i < length; i++) {
          const t = i / length;
          const env = Math.pow(1 - t, decayRate);
          const white = Math.random() * 2 - 1;
          prev = prev * 0.72 + white * 0.28;
          data[i] = prev * env * (i < rate * 0.02 ? i / (rate * 0.02) : 1);
        }
      }
      return impulse;
    }

    createHammerNoiseBuffer() {
      const rate = this.ctx.sampleRate;
      const length = Math.floor(rate * 0.04);
      const buf = this.ctx.createBuffer(1, length, rate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (rate * 0.0075));
      }
      return buf;
    }

    playNote(freq, velocity = 0.76) {
      if (this.muted) return;
      this.init();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const isJazz = this.voicing === 'jazz';
      const decayTime = this.isSustaining
        ? (isJazz ? 2.35 : 2.65)
        : (isJazz ? 0.85 : 0.92);

      const voiceFilter = this.ctx.createBiquadFilter();
      voiceFilter.type = 'lowpass';
      // Jazz mode: smoky warm club upright / vintage Rhodes warmth with rounded top end
      const peakCutoff = isJazz
        ? Math.min(2150, freq * 4.4 + 420)
        : Math.min(3950, freq * 6.8 + 720);
      const settleCutoff = isJazz
        ? Math.max(360, freq * 1.75)
        : Math.max(520, freq * 2.3);

      voiceFilter.frequency.setValueAtTime(peakCutoff, now);
      voiceFilter.frequency.exponentialRampToValueAtTime(settleCutoff, now + decayTime * 0.68);
      voiceFilter.Q.setValueAtTime(isJazz ? 1.25 : 0.85, now);

      const voiceGain = this.ctx.createGain();
      const amp = Math.max(0.06, Math.min(1, velocity)) * (isJazz ? 0.30 : 0.27);
      voiceGain.gain.setValueAtTime(0.0001, now);
      voiceGain.gain.linearRampToValueAtTime(amp, now + (isJazz ? 0.006 : 0.004));
      voiceGain.gain.exponentialRampToValueAtTime(amp * 0.46, now + 0.20);
      voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + decayTime);

      voiceFilter.connect(voiceGain);
      voiceGain.connect(this.dryGain);
      voiceGain.connect(this.convolver);

      const partials = isJazz
        ? [
            // Smoky Jazz Club voicing: warm fundamental + vintage chorus detune + warm bell 2nd/3rd harmonics
            { mult: 1.0,   detune: -3.2, gain: 0.72, type: 'sine',     durScale: 1.0 },
            { mult: 1.0,   detune: 3.2,  gain: 0.56, type: 'triangle', durScale: 0.95 },
            { mult: 2.0,   detune: 1.2,  gain: 0.34, type: 'sine',     durScale: 0.68 },
            { mult: 3.002, detune: -1.5, gain: 0.16, type: 'sine',     durScale: 0.42 },
            { mult: 4.005, detune: 2.0,  gain: 0.04, type: 'sine',     durScale: 0.22 }
          ]
        : [
            // Concert Grand voicing: crisp string unison & natural acoustic overtones
            { mult: 1.0,   detune: -1.3, gain: 0.66, type: 'triangle', durScale: 1.0 },
            { mult: 1.0,   detune: 1.3,  gain: 0.52, type: 'sine',     durScale: 1.0 },
            { mult: 2.001, detune: 0.5,  gain: 0.30, type: 'sine',     durScale: 0.72 },
            { mult: 3.004, detune: -0.8, gain: 0.13, type: 'sine',     durScale: 0.48 },
            { mult: 4.009, detune: 1.0,  gain: 0.055,type: 'sine',     durScale: 0.30 }
          ];

      partials.forEach((p) => {
        const osc = this.ctx.createOscillator();
        const pGain = this.ctx.createGain();
        osc.type = p.type;
        osc.frequency.setValueAtTime(freq * p.mult, now);
        osc.detune.setValueAtTime(p.detune, now);

        const pDur = decayTime * p.durScale;
        pGain.gain.setValueAtTime(p.gain, now);
        pGain.gain.exponentialRampToValueAtTime(0.0001, now + pDur);

        osc.connect(pGain);
        pGain.connect(voiceFilter);

        osc.start(now);
        osc.stop(now + pDur + 0.04);
      });

      if (this.noiseBuffer) {
        const hammer = this.ctx.createBufferSource();
        hammer.buffer = this.noiseBuffer;

        const hFilter = this.ctx.createBiquadFilter();
        hFilter.type = 'bandpass';
        hFilter.frequency.setValueAtTime(isJazz ? 720 : 1480, now);
        hFilter.Q.setValueAtTime(isJazz ? 1.4 : 1.6, now);

        const hGain = this.ctx.createGain();
        hGain.gain.setValueAtTime(isJazz ? amp * 0.22 : amp * 0.28, now);
        hGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

        hammer.connect(hFilter);
        hFilter.connect(hGain);
        hGain.connect(this.dryGain);
        hammer.start(now);
      }
    }
  }

  /* ------------------------------------------------------------------------
     2. Sympathetic Brass Strings Canvas
     ------------------------------------------------------------------------ */
  class StringsVisualizer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas ? canvas.getContext('2d') : null;
      this.numStrings = 13;
      this.strings = Array.from({ length: this.numStrings }, () => ({
        amp: 0,
        phase: 0,
        speed: 0.38
      }));
      this.rafId = null;

      if (this.canvas) {
        this.resize();
        window.addEventListener('resize', () => this.resize());
      }
    }

    resize() {
      if (!this.canvas || !this.ctx) return;
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.width = rect.width;
      this.height = rect.height;
      this.drawFrame();
    }

    strike(index, power = 1) {
      const clamped = ((index % this.numStrings) + this.numStrings) % this.numStrings;
      this.strings[clamped].amp = Math.min(3.8, 2.5 * power);
      this.strings[clamped].speed = 0.32 + clamped * 0.025;

      if (clamped + 7 < this.numStrings) {
        this.strings[clamped + 7].amp = Math.max(this.strings[clamped + 7].amp, 0.75 * power);
      }

      if (!this.rafId) {
        this.animate();
      }
    }

    animate() {
      let active = false;
      this.strings.forEach((s) => {
        if (s.amp > 0.02) {
          s.amp *= 0.942;
          s.phase += s.speed;
          active = true;
        } else {
          s.amp = 0;
        }
      });

      this.drawFrame();

      if (active) {
        this.rafId = requestAnimationFrame(() => this.animate());
      } else {
        this.rafId = null;
      }
    }

    drawFrame() {
      if (!this.ctx || !this.width) return;
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.width, this.height);

      const padY = 5;
      const usableH = this.height - padY * 2;

      for (let i = 0; i < this.numStrings; i++) {
        const y = padY + (usableH * i) / (this.numStrings - 1);
        const s = this.strings[i];
        const glow = Math.min(1, s.amp / 2.6);

        ctx.beginPath();
        ctx.strokeStyle = glow > 0.03
          ? `rgba(232, 188, 118, ${0.22 + glow * 0.65})`
          : 'rgba(205, 168, 110, 0.14)';
        ctx.lineWidth = glow > 0.05 ? 1.3 : 0.8;

        if (s.amp <= 0.02) {
          ctx.moveTo(0, y);
          ctx.lineTo(this.width, y);
        } else {
          const disp = Math.sin(s.phase) * s.amp;
          ctx.moveTo(0, y);
          ctx.quadraticCurveTo(this.width * 0.5, y + disp, this.width, y);
        }
        ctx.stroke();
      }
    }
  }

  /* ------------------------------------------------------------------------
     3. Pitch Table (Full Chromatic Support for Accompanying Left-Hand + C4-C5 Keys)
     ------------------------------------------------------------------------ */
  const PITCHES = {
    'Eb2': 77.78,  'Ab2': 103.83, 'A2': 110.00,  'Bb2': 116.54, 'B2': 123.47,
    'C3':  130.81, 'C#3': 138.59, 'D3': 146.83,  'Eb3': 155.56, 'E3': 164.81,
    'F3':  174.61, 'F#3': 185.00, 'G3': 196.00,  'G#3': 207.65, 'Ab3': 207.65,
    'A3':  220.00, 'Bb3': 233.08, 'B3': 246.94,
    // Visible C4 - C5 Octave
    'C4':  261.63, 'C#4': 277.18, 'D4': 293.66,  'D#4': 311.13, 'Eb4': 311.13,
    'E4':  329.63, 'F4':  349.23, 'F#4': 369.99, 'G4':  392.00, 'G#4': 415.30,
    'Ab4': 415.30, 'A4':  440.00, 'A#4': 466.16, 'Bb4': 466.16, 'B4':  493.88,
    'C5':  523.25
  };

  // Maps enharmonic notes to the visible C4 - C5 DOM key IDs
  const VISIBLE_KEY_NORMALIZE = {
    'C4': 'C4', 'C#4': 'C#4', 'D4': 'D4', 'D#4': 'D#4', 'Eb4': 'D#4',
    'E4': 'E4', 'F4': 'F4', 'F#4': 'F#4', 'G4': 'G4', 'G#4': 'G#4',
    'Ab4': 'G#4', 'A4': 'A4', 'A#4': 'A#4', 'Bb4': 'A#4', 'B4': 'B4', 'C5': 'C5'
  };

  const STRING_INDEX = {
    'C4': 0, 'C#4': 1, 'D4': 2, 'D#4': 3, 'E4': 4, 'F4': 5, 'F#4': 6,
    'G4': 7, 'G#4': 8, 'A4': 9, 'A#4': 10, 'B4': 11, 'C5': 12
  };

  /* ------------------------------------------------------------------------
     4. Three Recognizable Song Snippets with Expressive Fade-Off
        1) Mia & Sebastian's Theme (La La Land, A Major / F#m)
        2) Fly Me to the Moon (Jazz Swing in C Major / Am)
        3) Chopin - Nocturne in E-flat Major, Op. 9 No. 2
     ------------------------------------------------------------------------ */
  const SONGS = {
    lalaland: {
      title: "Mia & Sebastian's Theme",
      steps: [
        // Bar 1: Dmaj7 broken left hand + iconic C#4 F#4 G#4 A4 G#4 F#4 waltz melody
        { note: 'D3',  time: 0,    vel: 0.36, hold: 700 },
        { note: 'A3',  time: 260,  vel: 0.32, hold: 500 },
        { note: 'C#4', time: 0,    vel: 0.72, hold: 250 },
        { note: 'F#4', time: 270,  vel: 0.78, hold: 250 },
        { note: 'G#4', time: 540,  vel: 0.80, hold: 250 },
        { note: 'A4',  time: 810,  vel: 0.86, hold: 260 },
        { note: 'G#4', time: 1080, vel: 0.76, hold: 250 },
        { note: 'F#4', time: 1350, vel: 0.74, hold: 260 },
        // Bar 2: lands warmly on D4
        { note: 'D3',  time: 1640, vel: 0.34, hold: 900 },
        { note: 'A3',  time: 1940, vel: 0.30, hold: 700 },
        { note: 'D4',  time: 1640, vel: 0.80, hold: 1150 },

        // Bar 3: C#m7 / A harmony + repeat motif resolving to C#4
        { note: 'C#3', time: 3020, vel: 0.35, hold: 700 },
        { note: 'A3',  time: 3300, vel: 0.30, hold: 500 },
        { note: 'C#4', time: 3020, vel: 0.70, hold: 250 },
        { note: 'F#4', time: 3290, vel: 0.76, hold: 250 },
        { note: 'G#4', time: 3560, vel: 0.79, hold: 250 },
        { note: 'A4',  time: 3830, vel: 0.85, hold: 260 },
        { note: 'G#4', time: 4100, vel: 0.75, hold: 250 },
        { note: 'F#4', time: 4370, vel: 0.72, hold: 260 },
        // Bar 4: lands on C#4
        { note: 'A2',  time: 4660, vel: 0.34, hold: 900 },
        { note: 'E3',  time: 4960, vel: 0.30, hold: 700 },
        { note: 'C#4', time: 4660, vel: 0.76, hold: 1150 },

        // Bar 5: Bm7 -> E7 rising to B4
        { note: 'B2',  time: 6040, vel: 0.34, hold: 700 },
        { note: 'F#3', time: 6320, vel: 0.30, hold: 500 },
        { note: 'C#4', time: 6040, vel: 0.68, hold: 260 },
        { note: 'F#4', time: 6320, vel: 0.74, hold: 260 },
        { note: 'G#4', time: 6600, vel: 0.78, hold: 260 },
        { note: 'A4',  time: 6880, vel: 0.82, hold: 270 },
        { note: 'B4',  time: 7170, vel: 0.86, hold: 340 },
        { note: 'A4',  time: 7540, vel: 0.74, hold: 290 },

        // Bar 6-7: Ritardando & gentle decrescendo fade-off
        { note: 'E3',  time: 7880, vel: 0.30, hold: 900 },
        { note: 'G#4', time: 7880, vel: 0.68, hold: 420 },
        { note: 'F#4', time: 8340, vel: 0.60, hold: 450 },
        { note: 'D4',  time: 8840, vel: 0.50, hold: 520 },
        { note: 'A2',  time: 9460, vel: 0.24, hold: 1100 },
        { note: 'E3',  time: 9540, vel: 0.22, hold: 1050 },
        { note: 'C#4', time: 9620, vel: 0.42, hold: 1100 },
        { note: 'A4',  time: 10200,vel: 0.26, hold: 1200 }
      ]
    },

    flymoon: {
      title: 'Fly Me to the Moon',
      steps: [
        // "Fly me to the moon" (Am7 -> Dm7)
        { note: 'A2',  time: 0,    vel: 0.38, hold: 700 },
        { note: 'G3',  time: 40,   vel: 0.32, hold: 650 },
        { note: 'C5',  time: 0,    vel: 0.84, hold: 480 },
        { note: 'B4',  time: 520,  vel: 0.74, hold: 260 },
        { note: 'A4',  time: 820,  vel: 0.78, hold: 380 },
        { note: 'G4',  time: 1240, vel: 0.72, hold: 340 },

        { note: 'D3',  time: 1640, vel: 0.38, hold: 800 },
        { note: 'A3',  time: 1680, vel: 0.32, hold: 760 },
        { note: 'F4',  time: 1640, vel: 0.80, hold: 820 },
        { note: 'G4',  time: 2520, vel: 0.70, hold: 280 },
        { note: 'A4',  time: 2840, vel: 0.76, hold: 340 },

        // "let me play among the stars" (G7 -> Cmaj7)
        { note: 'G3',  time: 3240, vel: 0.36, hold: 700 },
        { note: 'B3',  time: 3280, vel: 0.30, hold: 660 },
        { note: 'C5',  time: 3240, vel: 0.82, hold: 420 },
        { note: 'B4',  time: 3700, vel: 0.76, hold: 340 },
        { note: 'A4',  time: 4080, vel: 0.74, hold: 340 },
        { note: 'G4',  time: 4460, vel: 0.70, hold: 300 },
        { note: 'F4',  time: 4800, vel: 0.68, hold: 280 },

        { note: 'C3',  time: 5140, vel: 0.36, hold: 950 },
        { note: 'B3',  time: 5190, vel: 0.30, hold: 900 },
        { note: 'E4',  time: 5140, vel: 0.78, hold: 1100 },

        // "Let me see what spring is like" (Fmaj7 -> Bm7b5)
        { note: 'F3',  time: 6500, vel: 0.35, hold: 700 },
        { note: 'A4',  time: 6500, vel: 0.76, hold: 440 },
        { note: 'G4',  time: 6980, vel: 0.70, hold: 260 },
        { note: 'F4',  time: 7280, vel: 0.72, hold: 360 },
        { note: 'E4',  time: 7680, vel: 0.68, hold: 340 },

        { note: 'B2',  time: 8060, vel: 0.32, hold: 760 },
        { note: 'D4',  time: 8060, vel: 0.74, hold: 720 },
        { note: 'E4',  time: 8820, vel: 0.64, hold: 280 },
        { note: 'F4',  time: 9140, vel: 0.66, hold: 320 },
        { note: 'A4',  time: 9500, vel: 0.70, hold: 380 },

        // "on Jupiter and Mars" (E7 -> Am9 gentle fade-off)
        { note: 'E3',  time: 9940, vel: 0.32, hold: 800 },
        { note: 'G#4', time: 9940, vel: 0.68, hold: 520 },
        { note: 'F4',  time: 10500,vel: 0.58, hold: 300 },
        { note: 'E4',  time: 10840,vel: 0.52, hold: 380 },
        { note: 'D4',  time: 11260,vel: 0.45, hold: 420 },

        { note: 'A2',  time: 11760,vel: 0.24, hold: 1200 },
        { note: 'E3',  time: 11830,vel: 0.22, hold: 1150 },
        { note: 'C4',  time: 11900,vel: 0.38, hold: 1200 },
        { note: 'E4',  time: 12020,vel: 0.26, hold: 1100 }
      ]
    },

    chopin: {
      title: 'Chopin - Nocturne in E-flat Major (Op. 9 No. 2)',
      steps: [
        // Pickup Bb3 -> Bar 1 in Eb Major (12/8 singing dolce)
        { note: 'Bb3', time: 0,    vel: 0.58, hold: 380 },

        { note: 'Eb2', time: 430,  vel: 0.34, hold: 850 },
        { note: 'G3',  time: 830,  vel: 0.26, hold: 480 },
        { note: 'Bb3', time: 830,  vel: 0.26, hold: 480 },
        { note: 'G4',  time: 430,  vel: 0.84, hold: 1050 },

        // Expressive turn: F4 G4 F4 Eb4 Bb3 G4
        { note: 'F4',  time: 1560, vel: 0.66, hold: 170 },
        { note: 'G4',  time: 1740, vel: 0.70, hold: 170 },
        { note: 'F4',  time: 1920, vel: 0.66, hold: 200 },
        { note: 'Eb4', time: 2140, vel: 0.72, hold: 420 },
        { note: 'Bb3', time: 2600, vel: 0.58, hold: 380 },

        // Bar 2: G4 -> C4 -> leap to high C5 -> G4 -> Bb4 Ab4 G4
        { note: 'Eb3', time: 3020, vel: 0.32, hold: 780 },
        { note: 'G4',  time: 3020, vel: 0.78, hold: 640 },
        { note: 'C4',  time: 3700, vel: 0.64, hold: 380 },

        { note: 'Ab2', time: 4140, vel: 0.34, hold: 850 },
        { note: 'Eb3', time: 4540, vel: 0.28, hold: 500 },
        { note: 'C5',  time: 4140, vel: 0.88, hold: 820 },
        { note: 'G4',  time: 5000, vel: 0.70, hold: 400 },

        { note: 'Bb4', time: 5460, vel: 0.74, hold: 340 },
        { note: 'Ab4', time: 5840, vel: 0.70, hold: 340 },
        { note: 'G4',  time: 6220, vel: 0.68, hold: 440 },

        // Bar 3: F4 -> G4 -> D4 -> Eb4 -> soft fading resolution
        { note: 'Bb2', time: 6720, vel: 0.30, hold: 800 },
        { note: 'F4',  time: 6720, vel: 0.66, hold: 580 },
        { note: 'G4',  time: 7340, vel: 0.64, hold: 400 },
        { note: 'D4',  time: 7780, vel: 0.54, hold: 500 },

        { note: 'Eb2', time: 8360, vel: 0.24, hold: 1200 },
        { note: 'Bb3', time: 8450, vel: 0.22, hold: 1150 },
        { note: 'Eb4', time: 8360, vel: 0.48, hold: 1100 },
        { note: 'C4',  time: 9520, vel: 0.30, hold: 1250 }
      ]
    }
  };

  /* ------------------------------------------------------------------------
     5. Minimalist, Non-Cringy Teaser Content (Zero Resume Stats, Zero Em Dashes)
     ------------------------------------------------------------------------ */
  const SECTIONS = {
    overture: {
      note: 'C4',
      title: 'Overture',
      render: () => `
        <div class="note-panel panel-split">
          <div>
            <p class="panel-kicker">C4 · Overture</p>
            <h2 class="panel-heading">Hey, I'm Tony.</h2>
            <p class="panel-text">
              Senior Software Engineer in Toronto and M.S. Computer Science student at Georgia Tech. Outside of work, I spend most of my free time at the piano.
            </p>
          </div>
          <div class="meta-pills">
            <div class="meta-pill">
              <span class="meta-pill-label">Work</span>
              <span>Senior SWE · PointClickCare</span>
            </div>
            <div class="meta-pill">
              <span class="meta-pill-label">Piano</span>
              <span>@thebowandkey &amp; TV's <em>Doc</em> S3</span>
            </div>
            <div class="meta-pill">
              <span class="meta-pill-label">Study</span>
              <span>M.S. CS · Georgia Tech</span>
            </div>
          </div>
        </div>
      `
    },

    stage: {
      note: 'D4',
      title: 'Stage',
      render: () => `
        <div class="note-panel">
          <p class="panel-kicker" style="margin-bottom: 0.65rem;">D4 · Stage &amp; Screen</p>
          <div class="mini-stage-grid">
            <div class="mini-stage-card" id="doc-card-container">
              <div class="mini-stage-thumb">
                <img src="assets/images/concert-stage.jpg" alt="Grand piano on a studio set" />
              </div>
              <div class="mini-stage-info">
                <h4>Cast on <em>Doc</em> (Season 3)</h4>
                <p>Featured on screen as a pianist in Season 3 of the TV drama <em>Doc</em>.</p>
                <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
                  <button type="button" class="btn-brass" data-play-doc="UmP8oyt6SbY">&#9654; Watch Clip</button>
                  <a href="https://youtu.be/UmP8oyt6SbY" target="_blank" rel="noopener noreferrer" class="btn-outline">YouTube &#8599;</a>
                </div>
              </div>
            </div>

            <div class="mini-stage-card">
              <div class="mini-stage-thumb">
                <img src="assets/images/bow-and-key.jpg" alt="Violin bow resting across piano keys" />
              </div>
              <div class="mini-stage-info">
                <h4>The Bow and Key</h4>
                <p>My YouTube channel for piano covers, classical pieces, and acoustic sessions.</p>
                <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
                  <a href="https://www.youtube.com/@thebowandkey" target="_blank" rel="noopener noreferrer" class="btn-brass">@thebowandkey &#8599;</a>
                </div>
              </div>
            </div>
          </div>
        </div>
      `
    },

    systems: {
      note: 'E4',
      title: 'Systems',
      render: () => `
        <div class="note-panel panel-split">
          <div>
            <p class="panel-kicker">E4 · Systems</p>
            <h2 class="panel-heading">PointClickCare</h2>
            <p class="panel-text">
              Senior Software Engineer building core backend services, high-volume clinical APIs, and AI code-migration workflows. Full technical details live on my resume.
            </p>
            <div class="panel-actions">
              <a href="assets/Tony_Chen_Resume.pdf" target="_blank" rel="noopener noreferrer" class="btn-brass">
                Resume PDF &#8599;
              </a>
            </div>
          </div>
          <div class="meta-pills">
            <div class="meta-pill">
              <span class="meta-pill-label">2026 - Now</span>
              <span>Senior Software Engineer</span>
            </div>
            <div class="meta-pill">
              <span class="meta-pill-label">2023 - 2026</span>
              <span>Intermediate Software Engineer</span>
            </div>
            <div class="meta-pill">
              <span class="meta-pill-label">2022 - 2023</span>
              <span>Junior Software Engineer</span>
            </div>
          </div>
        </div>
      `
    },

    builds: {
      note: 'F4',
      title: 'Builds',
      render: () => `
        <div class="note-panel">
          <p class="panel-kicker" style="margin-bottom: 0.6rem;">F4 · Selected Builds</p>
          <div class="mini-builds-grid">
            <a href="https://finalyze-ai-olive.vercel.app/" target="_blank" rel="noopener noreferrer" class="mini-build-link">
              <div class="mini-build-top">
                <span class="mini-build-name">Finalyze</span>
                <span class="mini-build-tag">Gemini · Next.js &#8599;</span>
              </div>
              <p class="mini-build-desc">AI spending categorization and visual trends from bank statements.</p>
            </a>

            <a href="https://glideguide.vercel.app" target="_blank" rel="noopener noreferrer" class="mini-build-link">
              <div class="mini-build-top">
                <span class="mini-build-name">GlideGuide</span>
                <span class="mini-build-tag">Next.js · React &#8599;</span>
              </div>
              <p class="mini-build-desc">Youth figure skating level guide built for families and clubs.</p>
            </a>

            <a href="https://tonychen11.github.io/RubiksAlgoGen/" target="_blank" rel="noopener noreferrer" class="mini-build-link">
              <div class="mini-build-top">
                <span class="mini-build-name">AlgoGen</span>
                <span class="mini-build-tag">Java · CFOP &#8599;</span>
              </div>
              <p class="mini-build-desc">Inverse permutation trainer for Rubik's Cube speedcubing practice.</p>
            </a>

            <a href="https://tonychen11.github.io/post-creds/" target="_blank" rel="noopener noreferrer" class="mini-build-link">
              <div class="mini-build-top">
                <span class="mini-build-name">PostCreds</span>
                <span class="mini-build-tag">TMDb API &#8599;</span>
              </div>
              <p class="mini-build-desc">Spoiler-free check for whether a movie has a post-credits scene.</p>
            </a>
          </div>
        </div>
      `
    },

    roots: {
      note: 'G4',
      title: 'Roots',
      render: () => `
        <div class="note-panel panel-split">
          <div class="meta-pills">
            <div class="meta-pill">
              <span class="meta-pill-label">Georgia Tech</span>
              <span>M.S. in Computer Science</span>
            </div>
            <div class="meta-pill">
              <span class="meta-pill-label">Queen's Univ.</span>
              <span>B.Comp · Software Design</span>
            </div>
          </div>
          <div>
            <p class="panel-kicker" style="margin-bottom: 0.55rem;">G4 · Core Stack (Tap to pluck)</p>
            <div class="chip-cloud">
              <button type="button" class="tone-chip" data-chip-freq="261.63">Java</button>
              <button type="button" class="tone-chip" data-chip-freq="293.66">Spring Boot</button>
              <button type="button" class="tone-chip" data-chip-freq="329.63">TypeScript</button>
              <button type="button" class="tone-chip" data-chip-freq="392.00">Next.js &amp; React</button>
              <button type="button" class="tone-chip" data-chip-freq="440.00">Python</button>
              <button type="button" class="tone-chip" data-chip-freq="523.25">SQL &amp; Redis</button>
              <button type="button" class="tone-chip" data-chip-freq="587.33">Docker &amp; K8s</button>
              <button type="button" class="tone-chip" data-chip-freq="659.25">Claude &amp; Gemini</button>
            </div>
          </div>
        </div>
      `
    },

    encore: {
      note: 'A4',
      title: 'Encore',
      render: () => `
        <div class="note-panel panel-split">
          <div>
            <p class="panel-kicker">A4 · Encore</p>
            <h2 class="panel-heading">Let's connect.</h2>
            <p class="panel-text">
              Reach out anytime about software engineering, piano, or creative collaborations.
            </p>
          </div>
          <div class="panel-actions" style="margin-top:0;">
            <button type="button" class="btn-brass" data-copy-email="tony.chen.swe@gmail.com">
              <span>Copy Email</span>
            </button>
            <a href="https://www.youtube.com/@thebowandkey" target="_blank" rel="noopener noreferrer" class="btn-outline">YouTube</a>
            <a href="https://github.com/tonychen11" target="_blank" rel="noopener noreferrer" class="btn-outline">GitHub</a>
            <a href="https://www.linkedin.com/in/tonychentc/" target="_blank" rel="noopener noreferrer" class="btn-outline">LinkedIn</a>
            <a href="assets/Tony_Chen_Resume.pdf" target="_blank" rel="noopener noreferrer" class="btn-outline">Resume PDF &#8599;</a>
          </div>
        </div>
      `
    }
  };

  /* ------------------------------------------------------------------------
     6. State & Interactive Wiring
     ------------------------------------------------------------------------ */
  const piano = new PianoEngine();
  const stringsViz = new StringsVisualizer(document.getElementById('strings-canvas'));

  const rootHtml = document.documentElement;
  const standViewport = document.getElementById('stand-viewport');
  const standReadout = document.getElementById('stand-readout');
  const diveBody = document.getElementById('dive-body');
  const diveNotePill = document.getElementById('dive-note-pill');
  const fallboardStatus = document.getElementById('fallboard-status');

  const btnVoicing = document.getElementById('btn-voicing');
  const voicingLabel = document.getElementById('voicing-label');
  const btnSustain = document.getElementById('btn-sustain');
  const btnTheme = document.getElementById('btn-theme');
  const themeLabel = document.getElementById('theme-label');
  const btnMute = document.getElementById('btn-mute');
  const muteLabel = document.getElementById('mute-label');
  const btnFreeplay = document.getElementById('btn-freeplay');
  const btnExitDive = document.getElementById('btn-exit-dive');

  const allKeyBtns = Array.from(document.querySelectorAll('.piano-key'));
  const keyByNote = new Map();
  const keyByShortcut = new Map();

  allKeyBtns.forEach((btn) => {
    keyByNote.set(btn.dataset.note, btn);
    if (btn.dataset.key) {
      keyByShortcut.set(btn.dataset.key.toLowerCase(), btn);
    }
  });

  let currentSection = 'overture';
  let freePlayLocked = false;
  let activeSongKey = null;
  let songTimers = [];

  function bindDynamicPanelEvents(container) {
    if (!container) return;

    container.querySelectorAll('.tone-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const freq = parseFloat(chip.dataset.chipFreq || '440');
        piano.playNote(freq, 0.68);
        stringsViz.strike(Math.floor(Math.random() * 13), 0.65);
      });
    });

    container.querySelectorAll('[data-play-doc]').forEach((watchBtn) => {
      watchBtn.addEventListener('click', () => {
        const videoId = watchBtn.dataset.playDoc || 'UmP8oyt6SbY';
        const card = watchBtn.closest('.mini-stage-card');
        if (!card) return;
        card.style.gridTemplateColumns = '1fr';
        card.innerHTML = `
          <div class="inline-video-box">
            <iframe
              src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0"
              title="Tony Chen as pianist in Doc Season 3"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowfullscreen
            ></iframe>
          </div>
        `;
      });
    });

    container.querySelectorAll('[data-copy-email]').forEach((copyBtn) => {
      copyBtn.addEventListener('click', async () => {
        const email = copyBtn.dataset.copyEmail || 'tony.chen.swe@gmail.com';
        try {
          await navigator.clipboard.writeText(email);
        } catch (_) {
          const t = document.createElement('textarea');
          t.value = email;
          document.body.appendChild(t);
          t.select();
          document.execCommand('copy');
          t.remove();
        }
        piano.playNote(523.25, 0.6);
        setTimeout(() => piano.playNote(659.25, 0.65), 100);
        const span = copyBtn.querySelector('span');
        if (span) {
          span.textContent = `Copied ${email}`;
          setTimeout(() => { span.textContent = 'Copy Email'; }, 2800);
        }
      });
    });
  }

  function renderSection(sectionId, diveNow = false) {
    const sec = SECTIONS[sectionId];
    if (!sec) return;
    currentSection = sectionId;

    if (standViewport) {
      standViewport.innerHTML = sec.render();
      bindDynamicPanelEvents(standViewport);
    }
    if (diveBody) {
      diveBody.innerHTML = sec.render();
      bindDynamicPanelEvents(diveBody);
    }
    if (diveNotePill) {
      diveNotePill.textContent = `${sec.note} · ${sec.title}`;
    }

    document.querySelectorAll('.stand-tab').forEach((tab) => {
      tab.classList.toggle('is-active', tab.dataset.openSection === sectionId);
    });

    allKeyBtns.forEach((k) => {
      k.classList.toggle('is-selected-note', k.dataset.section === sectionId);
    });

    if (diveNow && rootHtml.getAttribute('data-layout') === 'dive') {
      rootHtml.classList.add('is-dived');
    }
  }

  function exitDive() {
    rootHtml.classList.remove('is-dived');
    setTimeout(() => stringsViz.resize(), 60);
  }

  function setLayoutMode(mode) {
    rootHtml.setAttribute('data-layout', mode);
    rootHtml.classList.remove('is-dived');
    document.querySelectorAll('.compare-btn').forEach((b) => {
      b.classList.toggle('is-selected', b.dataset.setLayout === mode);
    });
    setTimeout(() => stringsViz.resize(), 60);
  }

  function updateReadout(noteName) {
    const freq = PITCHES[noteName];
    if (!freq) return;
    const modeText = piano.muted ? 'Muted' : (piano.voicing === 'jazz' ? 'Jazz' : 'Grand');
    if (standReadout) {
      standReadout.textContent = `${noteName} · ${freq.toFixed(1)} Hz · ${modeText}`;
    }
    if (fallboardStatus && !activeSongKey) {
      fallboardStatus.textContent = `${noteName} · ${freq.toFixed(1)} HZ · ${modeText.toUpperCase()}`;
    }
  }

  function animateVisibleKey(noteName, holdMs = 210) {
    const norm = VISIBLE_KEY_NORMALIZE[noteName];
    if (!norm) return;
    const btn = keyByNote.get(norm);
    if (!btn) return;
    btn.classList.add('is-pressed');
    setTimeout(() => btn.classList.remove('is-pressed'), holdMs);
  }

  function strikePitch(noteName, velocity = 0.78, holdMs = 220) {
    const freq = PITCHES[noteName];
    if (!freq) return;
    piano.playNote(freq, velocity);

    const norm = VISIBLE_KEY_NORMALIZE[noteName];
    if (norm !== undefined) {
      animateVisibleKey(norm, holdMs);
      stringsViz.strike(STRING_INDEX[norm] || 0, velocity);
      updateReadout(norm);
    } else {
      stringsViz.strike(0, velocity * 0.6);
    }
  }

  /* ------------------------------------------------------------------------
     7. Song Snippet Playback (Click to Play, Click Again to Stop)
     ------------------------------------------------------------------------ */
  function stopSong() {
    songTimers.forEach((id) => clearTimeout(id));
    songTimers = [];
    activeSongKey = null;
    document.querySelectorAll('.song-btn').forEach((b) => b.classList.remove('is-playing'));
    if (fallboardStatus) {
      fallboardStatus.textContent = 'C4 - C5 · PURE KEYS';
    }
  }

  function toggleSong(songKey) {
    if (activeSongKey === songKey) {
      stopSong();
      return;
    }
    const song = SONGS[songKey];
    if (!song) return;

    stopSong();
    activeSongKey = songKey;

    const btn = document.querySelector(`.song-btn[data-song="${songKey}"]`);
    if (btn) btn.classList.add('is-playing');
    if (fallboardStatus) {
      fallboardStatus.textContent = `PLAYING · ${song.title.toUpperCase()}`;
    }

    let maxEnd = 0;
    song.steps.forEach((step) => {
      maxEnd = Math.max(maxEnd, step.time + step.hold);
      const tId = setTimeout(() => {
        strikePitch(step.note, step.vel, step.hold);
      }, step.time);
      songTimers.push(tId);
    });

    const doneId = setTimeout(() => {
      stopSong();
    }, maxEnd + 200);
    songTimers.push(doneId);
  }

  /* ------------------------------------------------------------------------
     8. Event Listeners (Zero Mode Switching on Piano Keys!)
     ------------------------------------------------------------------------ */
  // Mouse / touch on piano keys: pure sound + optional section open (if labeled & not in Free Play)
  allKeyBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (activeSongKey) stopSong();
      const note = btn.dataset.note;
      strikePitch(note, 0.80, 240);

      if (!freePlayLocked && btn.dataset.section) {
        renderSection(btn.dataset.section, true);
      }
    });
  });

  // Physical laptop keyboard (A W S E D F T G Y H U J K): 100% pure musical playing, never flips modes or sections!
  const heldKeys = new Set();
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && rootHtml.classList.contains('is-dived')) {
      exitDive();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = document.activeElement ? document.activeElement.tagName : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    // Optional momentary damper sustain on Spacebar when not focused on a button
    if (e.code === 'Space' && tag !== 'BUTTON' && tag !== 'A') {
      e.preventDefault();
      piano.momentaryPedal = true;
      piano.updateMix();
      return;
    }

    const k = e.key.toLowerCase();
    if (heldKeys.has(k)) return;

    const btn = keyByShortcut.get(k);
    if (!btn) return;

    heldKeys.add(k);
    if (activeSongKey) stopSong();
    strikePitch(btn.dataset.note, 0.78, 230);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      piano.momentaryPedal = false;
      piano.updateMix();
      return;
    }
    heldKeys.delete(e.key.toLowerCase());
  });

  // Section Tabs (in Music Stand & Note Dive footer)
  document.querySelectorAll('[data-open-section]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const secId = tab.dataset.openSection;
      const tabNote = tab.dataset.tabNote;
      if (tabNote) strikePitch(tabNote, 0.74, 220);
      renderSection(secId, true);
    });
  });

  // Exit Note Dive
  if (btnExitDive) {
    btnExitDive.addEventListener('click', () => exitDive());
  }

  const brandHome = document.getElementById('brand-home-link');
  if (brandHome) {
    brandHome.addEventListener('click', (e) => {
      e.preventDefault();
      exitDive();
    });
  }

  // Compare Layout Switcher (Option 1: Music Stand vs. Option 2: Note Dive)
  document.querySelectorAll('[data-set-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setLayoutMode(btn.dataset.setLayout);
    });
  });

  // Free Play Lock Toggle
  if (btnFreeplay) {
    btnFreeplay.addEventListener('click', () => {
      freePlayLocked = !freePlayLocked;
      btnFreeplay.setAttribute('aria-pressed', String(freePlayLocked));
      const span = btnFreeplay.querySelector('span');
      if (span) span.textContent = freePlayLocked ? 'Free Play: On' : 'Free Play: Off';
    });
  }

  // Top Bar Controls: Grand vs. Jazz, Sustain, Night vs. Ivory, Mute
  if (btnVoicing) {
    btnVoicing.addEventListener('click', () => {
      piano.voicing = piano.voicing === 'grand' ? 'jazz' : 'grand';
      piano.updateMix();
      const isJazz = piano.voicing === 'jazz';
      btnVoicing.setAttribute('aria-pressed', String(isJazz));
      if (voicingLabel) voicingLabel.textContent = isJazz ? 'Jazz' : 'Grand';
      // Play a quick tastefully voiced chord preview so the user hears Grand vs. Jazz immediately
      if (isJazz) {
        ['C4', 'E4', 'G4', 'B4'].forEach((n, i) => setTimeout(() => strikePitch(n, 0.62, 320), i * 55));
      } else {
        ['C4', 'G4', 'C5'].forEach((n, i) => setTimeout(() => strikePitch(n, 0.65, 320), i * 55));
      }
    });
  }

  if (btnSustain) {
    btnSustain.addEventListener('click', () => {
      piano.sustain = !piano.sustain;
      piano.updateMix();
      btnSustain.setAttribute('aria-pressed', String(piano.sustain));
    });
  }

  if (btnTheme) {
    btnTheme.addEventListener('click', () => {
      const next = rootHtml.getAttribute('data-theme') === 'ivory' ? 'night' : 'ivory';
      rootHtml.setAttribute('data-theme', next);
      const isIvory = next === 'ivory';
      btnTheme.setAttribute('aria-pressed', String(isIvory));
      if (themeLabel) themeLabel.textContent = isIvory ? 'Ivory' : 'Night';
    });
  }

  if (btnMute) {
    btnMute.addEventListener('click', () => {
      piano.muted = !piano.muted;
      const soundOn = !piano.muted;
      btnMute.setAttribute('aria-pressed', String(soundOn));
      if (muteLabel) muteLabel.textContent = soundOn ? 'Sound On' : 'Muted';
    });
  }

  // 3 Song Snippet Buttons
  document.querySelectorAll('.song-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleSong(btn.dataset.song);
    });
  });

  // Initial render
  renderSection('overture', false);
})();
