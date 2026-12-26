/* ==========================================================================
   Tony Chen - The Grand Octave (Note Dive Edition)
   Hardware-Timed Legato Concert Grand Engine, 3 Solo Melodies & Score Dive
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     1. Warm Legato Concert Grand Synthesizer (Sample-Accurate Scheduling)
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
      this.activeSongSession = null;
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
      this.compressor.ratio.setValueAtTime(3.5, this.ctx.currentTime);
      this.compressor.attack.setValueAtTime(0.004, this.ctx.currentTime);
      this.compressor.release.setValueAtTime(0.24, this.ctx.currentTime);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.84, this.ctx.currentTime);

      this.dryGain = this.ctx.createGain();
      this.wetGain = this.ctx.createGain();
      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = this.createConcertHallImpulse(2.35, 2.55);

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
      const wet = this.isSustaining ? 0.34 : 0.17;
      this.dryGain.gain.setTargetAtTime(0.85, now, 0.03);
      this.wetGain.gain.setTargetAtTime(wet, now, 0.03);
    }

    createConcertHallImpulse(durationSec, decayRate) {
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
          prev = prev * 0.74 + white * 0.26;
          data[i] = prev * env * (i < rate * 0.022 ? i / (rate * 0.022) : 1);
        }
      }
      return impulse;
    }

    createHammerNoiseBuffer() {
      const rate = this.ctx.sampleRate;
      const length = Math.floor(rate * 0.035);
      const buf = this.ctx.createBuffer(1, length, rate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (rate * 0.0065));
      }
      return buf;
    }

    startSongSession() {
      this.cancelScheduledSongVoices();
      this.init();
      if (!this.ctx) return null;

      const dryBus = this.ctx.createGain();
      const wetBus = this.ctx.createGain();
      dryBus.gain.setValueAtTime(1, this.ctx.currentTime);
      wetBus.gain.setValueAtTime(1, this.ctx.currentTime);

      dryBus.connect(this.dryGain);
      wetBus.connect(this.convolver);

      const session = { dryBus, wetBus, sources: [] };
      this.activeSongSession = session;
      return session;
    }

    cancelScheduledSongVoices() {
      const session = this.activeSongSession;
      this.activeSongSession = null;
      if (!this.ctx || !session) return;

      const now = this.ctx.currentTime;
      try {
        session.dryBus.gain.cancelScheduledValues(now);
        session.dryBus.gain.setValueAtTime(session.dryBus.gain.value, now);
        session.dryBus.gain.linearRampToValueAtTime(0.0001, now + 0.035);

        session.wetBus.gain.cancelScheduledValues(now);
        session.wetBus.gain.setValueAtTime(session.wetBus.gain.value, now);
        session.wetBus.gain.linearRampToValueAtTime(0.0001, now + 0.035);
      } catch (_) {
        // Ignore ramp errors on suspended contexts
      }

      // Stop and disconnect all future scheduled oscillators AND hammer buffers after 45ms damper fade
      setTimeout(() => {
        session.sources.forEach((src) => {
          try {
            src.stop();
          } catch (_) {
            // Already finished
          }
          try {
            src.disconnect();
          } catch (_) {
            // Already disconnected
          }
        });
        try {
          session.dryBus.disconnect();
          session.wetBus.disconnect();
        } catch (_) {
          // Ignore
        }
      }, 48);
    }

    playNote(freq, velocity = 0.75, startOffsetSec = 0, songSession = null, options = null) {
      if (this.muted) return;
      this.init();
      if (!this.ctx) return;

      const isLegato = Boolean(options && options.legato);
      const t0 = this.ctx.currentTime + Math.max(0, startOffsetSec);
      const outDry = songSession ? songSession.dryBus : this.dryGain;
      const outWet = songSession ? songSession.wetBus : this.convolver;

      const holdDur = isLegato ? Math.max(0.18, options.holdSec || 0.38) : 0;
      const decayTime = isLegato
        ? holdDur + (this.isSustaining ? (holdDur >= 1.1 ? 1.55 : 0.72) : 0.34)
        : (this.isSustaining ? 3.15 : 1.05);

      // Smooth dynamic low-pass filter for warm singing cantabile tone
      const voiceFilter = this.ctx.createBiquadFilter();
      voiceFilter.type = 'lowpass';
      const peakCutoff = isLegato
        ? Math.min(2250, freq * 3.6 + 440)
        : Math.min(3400, freq * 5.8 + 640);
      const settleCutoff = isLegato
        ? Math.max(440, freq * 1.95)
        : Math.max(480, freq * 2.1);

      voiceFilter.frequency.setValueAtTime(peakCutoff, t0);
      voiceFilter.frequency.exponentialRampToValueAtTime(settleCutoff, t0 + decayTime * 0.72);
      voiceFilter.Q.setValueAtTime(isLegato ? 0.65 : 0.75, t0);

      const voiceGain = this.ctx.createGain();
      const amp = Math.max(0.05, Math.min(1, velocity)) * 0.26;
      voiceGain.gain.setValueAtTime(0.0001, t0);

      if (isLegato) {
        // Rounded cantabile finger-legato bloom & overlapping release so solo eighth/sixteenth melodies never sound choppy
        const sustainPoint = t0 + Math.max(0.06, holdDur * 0.88);
        voiceGain.gain.linearRampToValueAtTime(amp, t0 + 0.022);
        voiceGain.gain.exponentialRampToValueAtTime(amp * 0.80, sustainPoint);
        voiceGain.gain.exponentialRampToValueAtTime(0.0001, t0 + decayTime);
      } else {
        voiceGain.gain.linearRampToValueAtTime(amp, t0 + 0.007);
        voiceGain.gain.exponentialRampToValueAtTime(amp * 0.68, t0 + 0.48);
        voiceGain.gain.exponentialRampToValueAtTime(amp * 0.34, t0 + 1.35);
        voiceGain.gain.exponentialRampToValueAtTime(0.0001, t0 + decayTime);
      }

      voiceFilter.connect(voiceGain);
      voiceGain.connect(outDry);
      voiceGain.connect(outWet);

      const partials = [
        { mult: 1.0,   detune: -1.2, gain: 0.68, type: 'triangle', durScale: 1.0 },
        { mult: 1.0,   detune: 1.2,  gain: 0.54, type: 'sine',     durScale: 1.0 },
        { mult: 2.001, detune: 0.4,  gain: 0.26, type: 'sine',     durScale: 0.74 },
        { mult: 3.004, detune: -0.7, gain: 0.10, type: 'sine',     durScale: 0.48 },
        { mult: 4.009, detune: 0.9,  gain: 0.04, type: 'sine',     durScale: 0.28 }
      ];

      partials.forEach((p) => {
        const osc = this.ctx.createOscillator();
        const pGain = this.ctx.createGain();
        osc.type = p.type;
        osc.frequency.setValueAtTime(freq * p.mult, t0);
        osc.detune.setValueAtTime(p.detune, t0);

        const pDur = decayTime * p.durScale;
        pGain.gain.setValueAtTime(p.gain, t0);
        pGain.gain.exponentialRampToValueAtTime(0.0001, t0 + pDur);

        osc.connect(pGain);
        pGain.connect(voiceFilter);

        osc.start(t0);
        osc.stop(t0 + pDur + 0.05);
        if (songSession) {
          songSession.sources.push(osc);
        }
      });

      // Subtle felt-wood hammer touch routed through outDry so stopping a song silences future clicks too
      if (this.noiseBuffer) {
        const hammer = this.ctx.createBufferSource();
        hammer.buffer = this.noiseBuffer;

        const hFilter = this.ctx.createBiquadFilter();
        hFilter.type = 'bandpass';
        hFilter.frequency.setValueAtTime(isLegato ? 880 : 1150, t0);
        hFilter.Q.setValueAtTime(1.3, t0);

        const hGain = this.ctx.createGain();
        hGain.gain.setValueAtTime(amp * (isLegato ? 0.018 : 0.11), t0);
        hGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.026);

        hammer.connect(hFilter);
        hFilter.connect(hGain);
        hGain.connect(outDry);
        hammer.start(t0);
        if (songSession) {
          songSession.sources.push(hammer);
        }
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
        this.strings[clamped + 7].amp = Math.max(this.strings[clamped + 7].amp, 0.72 * power);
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
     3. Pitches & Clean Display Names (Without Octave Numbers)
     ------------------------------------------------------------------------ */
  const PITCHES = {
    'Bb3': 233.08,
    'C4':  261.63, 'C#4': 277.18, 'D4':  293.66, 'D#4': 311.13, 'Eb4': 311.13,
    'E4':  329.63, 'F4':  349.23, 'F#4': 369.99, 'G4':  392.00, 'G#4': 415.30,
    'Ab4': 415.30, 'A4':  440.00, 'A#4': 466.16, 'Bb4': 466.16, 'B4':  493.88,
    'C5':  523.25, 'C#5': 554.37
  };

  const VISIBLE_KEY_NORMALIZE = {
    'C4': 'C4', 'C#4': 'C#4', 'D4': 'D4', 'D#4': 'D#4', 'Eb4': 'D#4',
    'E4': 'E4', 'F4': 'F4', 'F#4': 'F#4', 'G4': 'G4', 'G#4': 'G#4',
    'Ab4': 'G#4', 'A4': 'A4', 'A#4': 'A#4', 'Bb4': 'A#4', 'B4': 'B4', 'C5': 'C5'
  };

  const CLEAN_NOTE_LABEL = {
    'C4': 'C', 'C#4': 'C#', 'D4': 'D', 'D#4': 'Eb', 'E4': 'E', 'F4': 'F',
    'F#4': 'F#', 'G4': 'G', 'G#4': 'Ab', 'A4': 'A', 'A#4': 'Bb', 'B4': 'B', 'C5': 'C'
  };

  const STRING_INDEX = {
    'C4': 0, 'C#4': 1, 'D4': 2, 'D#4': 3, 'E4': 4, 'F4': 5, 'F#4': 6,
    'G4': 7, 'G#4': 8, 'A4': 9, 'A#4': 10, 'B4': 11, 'C5': 12
  };

  /* ------------------------------------------------------------------------
     4. Three Favorite Pieces: Pure Right-Hand Legato Melodies (Verified Notes)
     ------------------------------------------------------------------------ */
  function buildLaLaLand() {
    // Mia & Sebastian's Theme (Justin Hurwitz, Key of A Major, 3/4 flowing waltz, legato cantabile)
    // Exact 8-bar melody:
    // Bars 1-2: C# F# G# A G# F# | D (dotted half, full 3 beats)
    // Bars 3-4: D  F# G# A G# F# | C# (dotted half, full 3 beats)
    // Bars 5-6: C# F# G# A G# F# | D (dotted half, full 3 beats)
    // Bars 7-8: B  A  G# A G# F# | C# (ritardando & gentle fade-off)
    const e = 0.285; // 1 eighth note in seconds (~105 BPM flowing solo waltz)
    const raw = [
      // Bar 1
      { note: 'C#4', beat: 0,  vel: 0.66, hold: 0.31 },
      { note: 'F#4', beat: 1,  vel: 0.72, hold: 0.31 },
      { note: 'G#4', beat: 2,  vel: 0.75, hold: 0.31 },
      { note: 'A4',  beat: 3,  vel: 0.80, hold: 0.31 },
      { note: 'G#4', beat: 4,  vel: 0.73, hold: 0.31 },
      { note: 'F#4', beat: 5,  vel: 0.69, hold: 0.31 },
      // Bar 2 (full 6-eighth-note measure on D4)
      { note: 'D4',  beat: 6,  vel: 0.76, hold: 1.68 },

      // Bar 3 (starts on D4)
      { note: 'D4',  beat: 12, vel: 0.66, hold: 0.31 },
      { note: 'F#4', beat: 13, vel: 0.71, hold: 0.31 },
      { note: 'G#4', beat: 14, vel: 0.74, hold: 0.31 },
      { note: 'A4',  beat: 15, vel: 0.79, hold: 0.31 },
      { note: 'G#4', beat: 16, vel: 0.72, hold: 0.31 },
      { note: 'F#4', beat: 17, vel: 0.68, hold: 0.31 },
      // Bar 4 (full 6-eighth-note measure on C#4)
      { note: 'C#4', beat: 18, vel: 0.74, hold: 1.68 },

      // Bar 5
      { note: 'C#4', beat: 24, vel: 0.65, hold: 0.31 },
      { note: 'F#4', beat: 25, vel: 0.70, hold: 0.31 },
      { note: 'G#4', beat: 26, vel: 0.73, hold: 0.31 },
      { note: 'A4',  beat: 27, vel: 0.78, hold: 0.31 },
      { note: 'G#4', beat: 28, vel: 0.71, hold: 0.31 },
      { note: 'F#4', beat: 29, vel: 0.67, hold: 0.31 },
      // Bar 6
      { note: 'D4',  beat: 30, vel: 0.75, hold: 1.68 },

      // Bar 7-8 (descending from B4 with expressive ritardando & fade-off)
      { note: 'B4',  beat: 36.00, vel: 0.76, hold: 0.34 },
      { note: 'A4',  beat: 37.08, vel: 0.71, hold: 0.35 },
      { note: 'G#4', beat: 38.22, vel: 0.67, hold: 0.37 },
      { note: 'A4',  beat: 39.44, vel: 0.64, hold: 0.40 },
      { note: 'G#4', beat: 40.78, vel: 0.55, hold: 0.44 },
      { note: 'F#4', beat: 42.26, vel: 0.45, hold: 0.52 },
      { note: 'C#4', beat: 43.98, vel: 0.34, hold: 1.75 }
    ];
    return raw.map((s) => ({ note: s.note, sec: s.beat * e, vel: s.vel, holdSec: s.hold, legato: true }));
  }

  function buildFlyMeToTheMoon() {
    // Fly Me to the Moon (Bart Howard, 4/4 medium swing, solo right-hand melody)
    // Every active measure uses the signature 4/4 swing cell: dotted-quarter (0.0), swung 8th (1.54), quarter (2.0), quarter (3.0)
    // Bar 1 (Am7):   C5 - B4 - A4 - G4   ("Fly me to the")
    // Bar 2 (Dm7):   F4 - G4 - A4 - C5   ("moon, let me play")
    // Bar 3 (G7):    B4 - A4 - G4 - F4   ("a-mong the sta-")
    // Bar 4 (Cmaj7): E4                  ("-ars")
    // Bar 5 (Fmaj7): A4 - G4 - F4 - E4   ("Let me see what")
    // Bar 6 (Bm7b5): D4 - E4 - F4 - A4   ("spring is like on")
    // Bar 7 (E7b9):  G#4 - F4 - E4 - D4  ("Ju-pi-ter and")
    // Bar 8 (Am7):   C4                  ("Mars")
    const q = 0.44; // 1 quarter beat in seconds (~136 BPM relaxed jazz swing)
    const raw = [
      // Bar 1: "Fly me to the"
      { note: 'C5',  beat: 0.00,  vel: 0.80, hold: 0.64 },
      { note: 'B4',  beat: 1.54,  vel: 0.70, hold: 0.20 },
      { note: 'A4',  beat: 2.00,  vel: 0.75, hold: 0.40 },
      { note: 'G4',  beat: 3.00,  vel: 0.71, hold: 0.40 },

      // Bar 2: "moon, let me play" (up G -> A -> C cleanly in Bar 2)
      { note: 'F4',  beat: 4.00,  vel: 0.78, hold: 0.65 },
      { note: 'G4',  beat: 5.54,  vel: 0.69, hold: 0.20 },
      { note: 'A4',  beat: 6.00,  vel: 0.74, hold: 0.40 },
      { note: 'C5',  beat: 7.00,  vel: 0.80, hold: 0.42 },

      // Bar 3: "a-mong the sta-" (down B -> A -> G -> F cleanly in Bar 3)
      { note: 'B4',  beat: 8.00,  vel: 0.77, hold: 0.64 },
      { note: 'A4',  beat: 9.54,  vel: 0.71, hold: 0.20 },
      { note: 'G4',  beat: 10.00, vel: 0.73, hold: 0.40 },
      { note: 'F4',  beat: 11.00, vel: 0.70, hold: 0.40 },

      // Bar 4: "-ars" (lands squarely on Bar 4 Beat 1)
      { note: 'E4',  beat: 12.00, vel: 0.75, hold: 1.35 },

      // Bar 5: "Let me see what"
      { note: 'A4',  beat: 16.00, vel: 0.76, hold: 0.64 },
      { note: 'G4',  beat: 17.54, vel: 0.68, hold: 0.20 },
      { note: 'F4',  beat: 18.00, vel: 0.72, hold: 0.40 },
      { note: 'E4',  beat: 19.00, vel: 0.68, hold: 0.40 },

      // Bar 6: "spring is like on"
      { note: 'D4',  beat: 20.00, vel: 0.74, hold: 0.64 },
      { note: 'E4',  beat: 21.54, vel: 0.66, hold: 0.20 },
      { note: 'F4',  beat: 22.00, vel: 0.70, hold: 0.40 },
      { note: 'A4',  beat: 23.00, vel: 0.72, hold: 0.40 },

      // Bar 7-8: "Ju-pi-ter and Mars" (gentle slowdown & fade-off)
      { note: 'G#4', beat: 24.00, vel: 0.70, hold: 0.66 },
      { note: 'F4',  beat: 25.58, vel: 0.60, hold: 0.22 },
      { note: 'E4',  beat: 26.10, vel: 0.54, hold: 0.44 },
      { note: 'D4',  beat: 27.20, vel: 0.45, hold: 0.48 },
      { note: 'C4',  beat: 28.45, vel: 0.35, hold: 1.50 }
    ];
    return raw.map((s) => ({ note: s.note, sec: s.beat * q, vel: s.vel, holdSec: s.hold }));
  }

  function buildTalkingToTheMoon() {
    // Bruno Mars - Talking to the Moon (Original Key: C# Minor / E Major, Moderately ~75 BPM, Hal Leonard score)
    // Exact 4/4 chorus beat positions (Beat 0.00 = Pre-chorus final bar Beat 3 pickup; Beat 2.00 = Chorus Bar 1 Beat 1)
    const q = 0.80; // 1 quarter beat in seconds (~75 BPM studio tempo)
    const raw = [
      // Pre-chorus Bar Beats 3-4 (4 eighth notes): "talk - ing to the"
      { note: 'C#4', beat: 0.00,  vel: 0.64, hold: 0.38 },
      { note: 'D#4', beat: 0.50,  vel: 0.67, hold: 0.38 },
      { note: 'E4',  beat: 1.00,  vel: 0.70, hold: 0.38 },
      { note: 'C#4', beat: 1.50,  vel: 0.66, hold: 0.38 },

      // Chorus Bar 1 (A -> B) & Bar 2 Beats 1-2 (C#m): "moo - oo - oon" (half, dotted-quarter, eighth+half)
      { note: 'B4',  beat: 2.00,  vel: 0.82, hold: 1.56 },
      { note: 'A4',  beat: 4.00,  vel: 0.76, hold: 1.16 },
      { note: 'G#4', beat: 5.50,  vel: 0.77, hold: 1.92 },

      // Chorus Bar 2 Beats 3-4 (16th, 16th, 8th, 8th, 8th): "try - ing to get to"
      { note: 'C#4', beat: 8.00,  vel: 0.63, hold: 0.19 },
      { note: 'D#4', beat: 8.25,  vel: 0.66, hold: 0.19 },
      { note: 'E4',  beat: 8.50,  vel: 0.70, hold: 0.38 },
      { note: 'E4',  beat: 9.00,  vel: 0.71, hold: 0.38 },
      { note: 'C#4', beat: 9.50,  vel: 0.66, hold: 0.38 },

      // Chorus Bar 3 (A -> B) & Bar 4 Beats 1-2 (C#m): "you - oo - ou"
      { note: 'B4',  beat: 10.00, vel: 0.81, hold: 1.56 },
      { note: 'A4',  beat: 12.00, vel: 0.75, hold: 1.16 },
      { note: 'G#4', beat: 13.50, vel: 0.76, hold: 1.92 },

      // Chorus Bar 4 Beats 3.5-4.5 (after eighth rest on Beat 3): "in ho - pes_"
      { note: 'G#4', beat: 16.50, vel: 0.68, hold: 0.38 },
      { note: 'G#4', beat: 17.00, vel: 0.71, hold: 0.38 },
      { note: 'A4',  beat: 17.50, vel: 0.76, hold: 0.58 },

      // Chorus Bar 5 (A -> B): "_ you're o-on _ the oth - er si - ide" (followed by eighth rest at 21.50)
      { note: 'G#4', beat: 18.25, vel: 0.70, hold: 0.19 },
      { note: 'G#4', beat: 18.50, vel: 0.72, hold: 0.19 },
      { note: 'A4',  beat: 18.75, vel: 0.77, hold: 0.38 },
      { note: 'G#4', beat: 19.25, vel: 0.71, hold: 0.19 },
      { note: 'G#4', beat: 19.50, vel: 0.72, hold: 0.19 },
      { note: 'A4',  beat: 19.75, vel: 0.76, hold: 0.19 },
      { note: 'G#4', beat: 20.00, vel: 0.74, hold: 0.38 },
      { note: 'F#4', beat: 20.50, vel: 0.75, hold: 0.80 },

      // Chorus Bar 6 (E -> B/D# -> C#m -> B): "talk - ing to _ me too - oo, Or am I a"
      { note: 'G#4', beat: 22.00, vel: 0.70, hold: 0.19 },
      { note: 'G#4', beat: 22.25, vel: 0.72, hold: 0.19 },
      { note: 'B4',  beat: 22.50, vel: 0.79, hold: 0.78 },
      { note: 'B4',  beat: 23.50, vel: 0.76, hold: 0.19 },
      { note: 'C#5', beat: 23.75, vel: 0.84, hold: 0.38 },
      { note: 'G#4', beat: 24.25, vel: 0.75, hold: 0.38 },
      { note: 'G#4', beat: 24.75, vel: 0.69, hold: 0.19 },
      { note: 'F#4', beat: 25.00, vel: 0.73, hold: 0.38 },
      { note: 'F#4', beat: 25.50, vel: 0.69, hold: 0.19 },
      { note: 'E4',  beat: 25.75, vel: 0.68, hold: 0.19 },

      // Chorus Bar 7 (A): "foo - ool _ who sits a - lone_"
      { note: 'E4',  beat: 26.00, vel: 0.74, hold: 0.38 },
      { note: 'C#4', beat: 26.50, vel: 0.73, hold: 1.56 },
      { note: 'E4',  beat: 28.75, vel: 0.67, hold: 0.19 },
      { note: 'G#4', beat: 29.00, vel: 0.73, hold: 0.38 },
      { note: 'E4',  beat: 29.50, vel: 0.68, hold: 0.19 },
      { note: 'F#4', beat: 29.75, vel: 0.72, hold: 1.56 },

      // Chorus Bars 8-9 (B -> C#m, with expressive ritardando & fade-off): "talk - ing to _ the moo - oon?"
      { note: 'G#4', beat: 31.75, vel: 0.66, hold: 0.21 },
      { note: 'F#4', beat: 32.02, vel: 0.61, hold: 0.40 },
      { note: 'E4',  beat: 32.56, vel: 0.56, hold: 0.62 },
      { note: 'D#4', beat: 33.36, vel: 0.49, hold: 0.24 },
      { note: 'E4',  beat: 33.68, vel: 0.45, hold: 0.64 },
      { note: 'C#4', beat: 34.48, vel: 0.35, hold: 1.85 }
    ];
    return raw.map((s) => ({ note: s.note, sec: s.beat * q, vel: s.vel, holdSec: s.hold, legato: true }));
  }

  const SONGS = {
    lalaland: {
      title: "Mia & Sebastian's Theme",
      steps: buildLaLaLand()
    },
    flymoon: {
      title: 'Fly Me to the Moon',
      steps: buildFlyMeToTheMoon()
    },
    talkingmoon: {
      title: 'Talking to the Moon',
      steps: buildTalkingToTheMoon()
    }
  };

  /* ------------------------------------------------------------------------
     5. Section & Upper Grand-Staff Metadata (System 1 Treble Staff Y Positions)
        System 1 Treble lines: E=94, G=83, B=72, D=61, F=50 (half-step = 5.5)
        Spaces: D=99.5, F=88.5, A=77.5; Middle C=105 (with ledger line)
     ------------------------------------------------------------------------ */
  const SECTION_META = {
    overture:   { note: 'C', staffY: 105,  ledger: true,  timeTop: '4',  timeBot: '4', tempo: 'Preludio · Moderato',     title: 'Overture' },
    stage:      { note: 'D', staffY: 99.5, ledger: false, timeTop: '3',  timeBot: '4', tempo: 'Valzer · Espressivo',     title: 'Stage' },
    repertoire: { note: 'E', staffY: 94,   ledger: false, timeTop: '4',  timeBot: '4', tempo: 'Risoluto · Tempo giusto', title: 'Repertoire' },
    etudes:     { note: 'F', staffY: 88.5, ledger: false, timeTop: '6',  timeBot: '8', tempo: 'Allegretto scherzando',   title: 'Etudes' },
    roots:      { note: 'G', staffY: 83,   ledger: false, timeTop: '2',  timeBot: '4', tempo: 'Semplice',                title: 'Roots' },
    encore:     { note: 'A', staffY: 77.5, ledger: false, timeTop: '12', timeBot: '8', tempo: 'Andante cantabile',       title: 'Encore' }
  };

  /* ------------------------------------------------------------------------
     6. DOM & Interactive Controller
     ------------------------------------------------------------------------ */
  const piano = new PianoEngine();
  const stringsViz = new StringsVisualizer(document.getElementById('strings-canvas'));

  const rootHtml = document.documentElement;
  const diveBody = document.getElementById('dive-body');
  const diveNotePill = document.getElementById('dive-note-pill');
  const diveNoteBurst = document.getElementById('dive-note-burst');
  const fallboardStatus = document.getElementById('fallboard-status');

  const staffNoteGroup = document.getElementById('active-staff-note');
  const staffLedger = document.getElementById('active-staff-ledger');
  const staffTempoMark = document.getElementById('staff-tempo-mark');
  const timeTopTreble = document.getElementById('staff-time-top-treble');
  const timeBotTreble = document.getElementById('staff-time-bot-treble');
  const timeTopBass = document.getElementById('staff-time-top-bass');
  const timeBotBass = document.getElementById('staff-time-bot-bass');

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

  let freePlayLocked = false;
  let activeSongKey = null;
  let songUiTimers = [];

  // Bind interactive Claude chip chord, inline Doc clip, and email copy inside panels
  if (diveBody) {
    diveBody.querySelectorAll('.tone-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        if (chip.dataset.chipChord === 'claude') {
          // Warm rolled Cmaj7 arpeggio for the deadpan single-item stack
          [261.63, 329.63, 392.00, 493.88, 523.25].forEach((f, idx) => {
            piano.playNote(f, 0.56 + idx * 0.04, idx * 0.055, null);
          });
          return;
        }
        const freq = parseFloat(chip.dataset.chipFreq || '440');
        piano.playNote(freq, 0.68, 0, null);
      });
    });

    diveBody.querySelectorAll('[data-play-doc]').forEach((watchBtn) => {
      watchBtn.addEventListener('click', () => {
        const videoId = watchBtn.dataset.playDoc || 'UmP8oyt6SbY';
        const card = watchBtn.closest('.mini-stage-card');
        if (!card) return;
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

    diveBody.querySelectorAll('[data-copy-email]').forEach((copyBtn) => {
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
        piano.playNote(523.25, 0.58, 0, null);
        piano.playNote(659.25, 0.64, 0.11, null);
        const span = copyBtn.querySelector('span');
        if (span) {
          span.textContent = `Copied ${email}`;
          setTimeout(() => { span.textContent = 'Copy Email'; }, 2800);
        }
      });
    });
  }

  function updateSheetMusicBackdrop(sec) {
    if (staffNoteGroup) {
      staffNoteGroup.setAttribute('transform', `translate(172, ${sec.staffY})`);
    }
    if (staffLedger) {
      staffLedger.style.display = sec.ledger ? 'block' : 'none';
    }
    if (staffTempoMark) {
      staffTempoMark.textContent = sec.tempo;
    }
    if (timeTopTreble) timeTopTreble.textContent = sec.timeTop;
    if (timeBotTreble) timeBotTreble.textContent = sec.timeBot;
    if (timeTopBass) timeTopBass.textContent = sec.timeTop;
    if (timeBotBass) timeBotBass.textContent = sec.timeBot;
  }

  function triggerDiveNoteBurst(originEl) {
    if (originEl) {
      const rect = originEl.getBoundingClientRect();
      const pctX = ((rect.left + rect.width / 2) / Math.max(1, window.innerWidth)) * 100;
      const pctY = ((rect.top + rect.height * 0.42) / Math.max(1, window.innerHeight)) * 100;
      rootHtml.style.setProperty('--dive-origin-x', `${pctX.toFixed(1)}%`);
      rootHtml.style.setProperty('--dive-origin-y', `${pctY.toFixed(1)}%`);
    } else {
      rootHtml.style.setProperty('--dive-origin-x', '50%');
      rootHtml.style.setProperty('--dive-origin-y', '58%');
    }

    if (diveNoteBurst) {
      diveNoteBurst.classList.remove('is-animating');
      void diveNoteBurst.offsetWidth;
      diveNoteBurst.classList.add('is-animating');
    }
  }

  function diveIntoSection(sectionId, originEl = null) {
    const sec = SECTION_META[sectionId];
    if (!sec || !diveBody) return;

    triggerDiveNoteBurst(originEl);
    updateSheetMusicBackdrop(sec);

    diveBody.querySelectorAll('.note-panel').forEach((panel) => {
      panel.hidden = panel.dataset.panel !== sectionId;
    });

    if (diveNotePill) {
      diveNotePill.textContent = `${sec.note} · ${sec.title}`;
    }

    document.querySelectorAll('.note-tab').forEach((tab) => {
      tab.classList.toggle('is-active', tab.dataset.openSection === sectionId);
    });

    rootHtml.classList.add('is-dived');
  }

  function exitDive() {
    rootHtml.classList.remove('is-dived');
    setTimeout(() => stringsViz.resize(), 80);
  }

  function updateFallboardNote(normNote) {
    const clean = CLEAN_NOTE_LABEL[normNote];
    const freq = PITCHES[normNote];
    if (!clean || !freq || !fallboardStatus || activeSongKey) return;
    const modeText = piano.muted ? 'MUTED' : 'CONCERT GRAND';
    fallboardStatus.textContent = `NOTE ${clean} · ${freq.toFixed(1)} HZ · ${modeText}`;
  }

  function animateVisibleKey(normNote, holdMs = 220) {
    const btn = keyByNote.get(normNote);
    if (!btn) return;
    btn.classList.add('is-pressed');
    setTimeout(() => btn.classList.remove('is-pressed'), holdMs);
  }

  function strikeImmediate(noteName, velocity = 0.78, holdMs = 230) {
    const freq = PITCHES[noteName];
    if (!freq) return;
    piano.playNote(freq, velocity, 0, null);

    const norm = VISIBLE_KEY_NORMALIZE[noteName];
    if (norm) {
      animateVisibleKey(norm, holdMs);
      stringsViz.strike(STRING_INDEX[norm] || 0, velocity);
      updateFallboardNote(norm);
    }
  }

  /* ------------------------------------------------------------------------
     7. Hardware-Clocked Favorite Piece Playback
     ------------------------------------------------------------------------ */
  function stopSong() {
    songUiTimers.forEach((id) => clearTimeout(id));
    songUiTimers = [];
    piano.cancelScheduledSongVoices();
    activeSongKey = null;
    document.querySelectorAll('.song-btn').forEach((b) => b.classList.remove('is-playing'));
    if (fallboardStatus) {
      fallboardStatus.textContent = 'CONCERT GRAND';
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
    const songSession = piano.startSongSession();
    activeSongKey = songKey;

    const btn = document.querySelector(`.song-btn[data-song="${songKey}"]`);
    if (btn) btn.classList.add('is-playing');
    if (fallboardStatus) {
      fallboardStatus.textContent = `PLAYING · ${song.title.toUpperCase()}`;
    }

    const leadInSec = 0.05;
    let maxEndSec = 0;

    // Schedule all audio notes on Web Audio's hardware clock through the stoppable songSession bus
    song.steps.forEach((step) => {
      const freq = PITCHES[step.note];
      if (!freq) return;

      const startSec = leadInSec + step.sec;
      maxEndSec = Math.max(maxEndSec, startSec + step.holdSec);

      const noteOpts = step.legato ? { legato: true, holdSec: step.holdSec } : null;
      piano.playNote(freq, step.vel, startSec, songSession, noteOpts);

      // Sync visual key press & string shimmer
      const norm = VISIBLE_KEY_NORMALIZE[step.note];
      const uiTimer = setTimeout(() => {
        if (norm) {
          animateVisibleKey(norm, Math.max(150, step.holdSec * 850));
          stringsViz.strike(STRING_INDEX[norm] || 0, step.vel);
        } else {
          stringsViz.strike(12, step.vel * 0.72);
        }
      }, startSec * 1000);
      songUiTimers.push(uiTimer);
    });

    const endTimer = setTimeout(() => {
      activeSongKey = null;
      piano.activeSongSession = null;
      document.querySelectorAll('.song-btn').forEach((b) => b.classList.remove('is-playing'));
      if (fallboardStatus) {
        fallboardStatus.textContent = 'CONCERT GRAND';
      }
    }, (maxEndSec + 0.6) * 1000);
    songUiTimers.push(endTimer);
  }

  /* ------------------------------------------------------------------------
     8. Event Listeners
     ------------------------------------------------------------------------ */
  allKeyBtns.forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (activeSongKey) stopSong();
      strikeImmediate(btn.dataset.note, 0.80, 240);

      // Release pointer focus so clicking keys never leaves a sticky focus ring
      if (e.detail > 0) {
        btn.blur();
      }

      if (!freePlayLocked && btn.dataset.section) {
        diveIntoSection(btn.dataset.section, btn);
      }
    });
  });

  // Physical laptop keyboard (A W S E D F T G Y H U J K): pure musical playing
  const heldKeys = new Set();
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && rootHtml.classList.contains('is-dived')) {
      exitDive();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = document.activeElement ? document.activeElement.tagName : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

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
    strikeImmediate(btn.dataset.note, 0.78, 230);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      piano.momentaryPedal = false;
      piano.updateMix();
      return;
    }
    heldKeys.delete(e.key.toLowerCase());
  });

  // Note Dive music-stand ledge switcher pills
  document.querySelectorAll('[data-open-section]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const secId = tab.dataset.openSection;
      const tabNote = tab.dataset.tabNote;
      if (tabNote) strikeImmediate(tabNote, 0.74, 220);
      diveIntoSection(secId, tab);
    });
  });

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

  if (btnFreeplay) {
    btnFreeplay.addEventListener('click', () => {
      freePlayLocked = !freePlayLocked;
      btnFreeplay.setAttribute('aria-pressed', String(freePlayLocked));
      const span = btnFreeplay.querySelector('span');
      if (span) span.textContent = freePlayLocked ? 'Free Play: On' : 'Free Play: Off';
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
      if (piano.muted && activeSongKey) stopSong();
      const soundOn = !piano.muted;
      btnMute.setAttribute('aria-pressed', String(soundOn));
      if (muteLabel) muteLabel.textContent = soundOn ? 'Sound On' : 'Muted';
    });
  }

  document.querySelectorAll('.song-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleSong(btn.dataset.song);
    });
  });
})();
