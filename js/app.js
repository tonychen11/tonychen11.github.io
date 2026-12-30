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
        // Asleep for any reason (idle tab, phone call, lid closed): wake it
        if (this.ctx.state !== 'running') {
          this.ctx.resume().catch(() => {});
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

    // After the tab has been in the background the browser puts the audio engine to sleep, and the
    // first note then waits for it to wake. Call this as soon as the visitor is back (tab shown,
    // window focused, pointer pressed) so it is already awake by the time a key is struck.
    wake() {
      if (!this.ctx) return;
      if (this.ctx.state !== 'running') {
        this.ctx.resume().catch(() => {});
      }
      // A moment of silence reopens the sound output without anything being heard
      try {
        const blip = this.ctx.createBufferSource();
        blip.buffer = this.ctx.createBuffer(1, Math.max(1, Math.floor(this.ctx.sampleRate * 0.05)), this.ctx.sampleRate);
        blip.connect(this.ctx.destination);
        blip.start();
      } catch (_) {
        // Nothing to do: the next note wakes it the slow way, as before
      }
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

    // fadeSec: how quickly the piece dies away (a short damper fade to stop, longer for a pause)
    cancelScheduledSongVoices(fadeSec = 0.035) {
      const session = this.activeSongSession;
      this.activeSongSession = null;
      if (!this.ctx || !session) return;

      const now = this.ctx.currentTime;
      try {
        session.dryBus.gain.cancelScheduledValues(now);
        session.dryBus.gain.setValueAtTime(session.dryBus.gain.value, now);
        session.dryBus.gain.linearRampToValueAtTime(0.0001, now + fadeSec);

        session.wetBus.gain.cancelScheduledValues(now);
        session.wetBus.gain.setValueAtTime(session.wetBus.gain.value, now);
        session.wetBus.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      } catch (_) {
        // Ignore ramp errors on suspended contexts
      }

      // Stop and disconnect all future scheduled oscillators AND hammer buffers once the fade is done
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
      }, fadeSec * 1000 + 13);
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
        ? holdDur + (this.isSustaining ? (options.releaseSec || (holdDur >= 1.1 ? 1.55 : 0.72)) : 0.34)
        : (this.isSustaining ? 3.15 : 1.05);

      // Smooth dynamic low-pass filter for warm singing cantabile tone
      const voiceFilter = this.ctx.createBiquadFilter();
      voiceFilter.type = 'lowpass';
      // brightness < 1 closes the tone filter for a softer, more veiled sound
      const bright = (options && options.brightness) || 1;
      const peakCutoff = (isLegato
        ? Math.min(2250, freq * 3.6 + 440)
        : Math.min(3400, freq * 5.8 + 640)) * bright;
      const settleCutoff = (isLegato
        ? Math.max(440, freq * 1.95)
        : Math.max(480, freq * 2.1)) * bright;

      voiceFilter.frequency.setValueAtTime(peakCutoff, t0);
      voiceFilter.frequency.exponentialRampToValueAtTime(settleCutoff, t0 + decayTime * 0.72);
      voiceFilter.Q.setValueAtTime(isLegato ? 0.65 : 0.75, t0);

      const voiceGain = this.ctx.createGain();
      const amp = Math.max(0.05, Math.min(1, velocity)) * 0.26;
      voiceGain.gain.setValueAtTime(0.0001, t0);

      if (isLegato) {
        // Rounded cantabile finger-legato bloom & overlapping release so solo eighth/sixteenth melodies never sound choppy
        const sustainPoint = t0 + Math.max(0.06, holdDur * 0.88);
        voiceGain.gain.linearRampToValueAtTime(amp, t0 + (options.attackSec || 0.022));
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
        // hammer > 1 brings out the felt-on-string knock, < 1 softens it
        hGain.gain.setValueAtTime(amp * (isLegato ? 0.018 : 0.11) * ((options && options.hammer) || 1), t0);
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
    'C4': 'C', 'C#4': 'C♯/D♭', 'D4': 'D', 'D#4': 'D♯/E♭', 'E4': 'E', 'F4': 'F',
    'F#4': 'F♯/G♭', 'G4': 'G', 'G#4': 'G♯/A♭', 'A4': 'A', 'A#4': 'A♯/B♭', 'B4': 'B', 'C5': 'C'
  };

  const STRING_INDEX = {
    'C4': 0, 'C#4': 1, 'D4': 2, 'D#4': 3, 'E4': 4, 'F4': 5, 'F#4': 6,
    'G4': 7, 'G#4': 8, 'A4': 9, 'A#4': 10, 'B4': 11, 'C5': 12
  };

  /* ------------------------------------------------------------------------
     4. Three Favorite Pieces: Pure Right-Hand Legato Melodies (Verified Notes)
     ------------------------------------------------------------------------ */
  /* Mia & Sebastian's Theme: timing shared by both hands.
     The theme is played freely, not in strict time. These gaps follow a pianist's recorded
     performance of the theme (note timings read from a MIDI file), whose overall pace matches the
     soundtrack: about 18 seconds for the eight bars. Each run lingers on its first eighth, moves
     ahead through the middle, and broadens into the long note, which is held about a third longer
     than the bar before it. Beats are eighth notes; a two-bar unit is twelve of them. */
  const MIA_EIGHTH = 60 / 76 / 2;                              // an eighth at the printed tempo (sets the left hand's note lengths)
  const MIA_RUN_SEC = [0.40, 0.35, 0.33, 0.32, 0.31, 0.43];    // gap after each of the six eighths in a run
  const MIA_HELD_SEC = 2.72;                                   // the dotted-half bar that follows
  const miaBeatStart = [0];
  for (let b = 0; b < 48; b++) {
    miaBeatStart.push(miaBeatStart[b] + (b % 12 < 6 ? MIA_RUN_SEC[b % 12] : MIA_HELD_SEC / 6));
  }
  // All four phrases, the last included, are shaped the same way: no extra slowing at the end
  const miaSecAt = (beat) => miaBeatStart[Math.round(beat)];

  function buildLaLaLandLeft() {
    // The left hand from the published piano solo: a held bass note on beat 1, then the
    // inner notes on beats 2 and 3. Beats are eighths, so a bar's three beats fall on 0, 2 and 4.
    return leftHand([
      [0, 'A2', 5.6, 0.34], [2, 'G#3', 4, 0.23],                           // bar 1
      [6, 'B2', 5.6, 0.34], [8, 'A3', 4, 0.23],                            // bar 2
      [12, 'E3', 5.6, 0.34], [14, 'A3 B3', 4, 0.22],                       // bar 3
      [18, 'A2', 5.6, 0.34], [20, 'G#3', 2, 0.23], [22, 'F#3', 2, 0.23],   // bar 4
      [24, 'A2', 5.6, 0.34], [26, 'E3 G#3', 2, 0.22], [28, 'E3', 2, 0.22], // bar 5
      [30, 'B2', 5.6, 0.34], [32, 'A3', 2, 0.23], [34, 'B3', 2, 0.23],     // bar 6
      [36, 'E3', 6.5, 0.32], [38, 'A3 D4', 4, 0.21],                     // bar 7
      [42, 'A2', 6, 0.28], [44, 'E3 G#3', 4, 0.18]                          // bar 8
    ], MIA_EIGHTH, miaSecAt);
  }

  function buildLaLaLand() {
    // Mia & Sebastian's Theme (Justin Hurwitz, Key of A Major, 3/4, legato cantabile)
    // Exact 8-bar melody:
    // Bars 1-2: C# F# G# A G# F# | D (dotted half, full 3 beats)
    // Bars 3-4: D  F# G# A G# F# | C# (dotted half, full 3 beats)
    // Bars 5-6: C# F# G# A G# F# | D (dotted half, full 3 beats)
    // Bars 7-8: B  A  G# A G# F# | C# (ritardando & gentle fade-off)
    // The ending's holds were voiced at an older, faster eighth (0.285 s) and stretch with the tempo
    const holdScale = MIA_EIGHTH / 0.285;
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
      { note: 'A4',  beat: 37.00, vel: 0.71, hold: 0.35 },
      { note: 'G#4', beat: 38.00, vel: 0.67, hold: 0.37 },
      { note: 'A4',  beat: 39.00, vel: 0.64, hold: 0.40 },
      { note: 'G#4', beat: 40.00, vel: 0.55, hold: 0.44 },
      { note: 'F#4', beat: 41.00, vel: 0.45, hold: 0.52 },
      { note: 'C#4', beat: 42.00, vel: 0.34, hold: 1.75 }
    ];
    // Pedalled legato: each eighth is held well into the next one, every note starts with a softer
    // touch and rings on after release, so the line sings instead of stepping. Notes and timing are untouched.
    // Rubato comes from miaSecAt (below the songs): the run notes are held half as long again as
    // the gap to the next one, so they overlap; the long notes last their whole bar.
    return raw.map((s) => {
      const inRubato = true; // every phrase, the last included
      const spot = s.beat % 12;
      // A little more legato: each run note is held three quarters of the way through the next
      // (it was half), with a slightly softer start. The ring after release is unchanged.
      const holdSec = inRubato
        ? (spot < 6 ? MIA_RUN_SEC[spot] * 1.75 : MIA_HELD_SEC)
        : s.hold * holdScale * (s.hold < 0.6 ? 1.45 : 1.05);
      return { note: s.note, sec: miaSecAt(s.beat), vel: s.vel * 0.84, holdSec, legato: true, attackSec: 0.05, releaseSec: 1.6 }; // played a little softer
    });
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

      // Bar 7-8: "Ju-pi-ter and Mars" (in time, getting softer)
      { note: 'G#4', beat: 24.00, vel: 0.70, hold: 0.66 },
      { note: 'F4',  beat: 25.54, vel: 0.60, hold: 0.22 },
      { note: 'E4',  beat: 26.00, vel: 0.54, hold: 0.44 },
      { note: 'D4',  beat: 27.00, vel: 0.45, hold: 0.48 },
      { note: 'C4',  beat: 28.00, vel: 0.35, hold: 1.50 }
    ];
    return raw.map((s) => ({ note: s.note, sec: s.beat * q, vel: s.vel, holdSec: s.hold }));
  }

  function buildJustTheWayYouAre() {
    // Bruno Mars - Just the Way You Are (original key F major, 4/4, 109 BPM)
    // First half of the chorus, "When I see your face" through "just the way you are".
    // Everything sits on an eighth-note grid, and nearly every phrase lands on the "and" of 4
    // and ties over the barline. Beats count from the first note; dur is in beats.
    const q = 60 / 109; // one quarter-note beat in seconds
    const raw = [
      // "When I see your face"
      { note: 'C4',  beat: 0.0,  dur: 0.5, vel: 0.62 },
      { note: 'C4',  beat: 0.5,  dur: 0.5, vel: 0.64 },
      { note: 'F4',  beat: 1.0,  dur: 0.5, vel: 0.70 },
      { note: 'G4',  beat: 1.5,  dur: 1.0, vel: 0.74 },
      { note: 'A4',  beat: 2.5,  dur: 2.0, vel: 0.80 },

      // "There's not a thing that I would change"
      { note: 'C4',  beat: 8.5,  dur: 0.5, vel: 0.62 },
      { note: 'F4',  beat: 9.0,  dur: 0.5, vel: 0.69 },
      { note: 'G4',  beat: 9.5,  dur: 1.0, vel: 0.73 },
      { note: 'A4',  beat: 10.5, dur: 1.0, vel: 0.78 },
      { note: 'G4',  beat: 11.5, dur: 1.0, vel: 0.73 },
      { note: 'F4',  beat: 12.5, dur: 1.0, vel: 0.70 },
      { note: 'G4',  beat: 13.5, dur: 1.0, vel: 0.72 },
      { note: 'F4',  beat: 14.5, dur: 2.0, vel: 0.74 },

      // "'Cause you're amazing"
      { note: 'F4',  beat: 17.0, dur: 0.5, vel: 0.66 },
      { note: 'F4',  beat: 17.5, dur: 0.5, vel: 0.68 },
      { note: 'G4',  beat: 18.0, dur: 0.5, vel: 0.72 },
      { note: 'A4',  beat: 18.5, dur: 1.0, vel: 0.79 }, // tied over the barline
      { note: 'G4',  beat: 19.5, dur: 2.0, vel: 0.74 },

      // "Just the way you are" (in time, getting softer)
      { note: 'Bb4', beat: 22.5, dur: 1.0, vel: 0.80 },
      { note: 'A4',  beat: 23.5, dur: 1.0, vel: 0.72 },
      { note: 'F4',  beat: 24.5, dur: 1.0, vel: 0.64 },
      { note: 'G4',  beat: 25.5, dur: 1.0, vel: 0.56 },
      { note: 'F4',  beat: 26.5, dur: 3.0, vel: 0.44 }
    ];
    return raw.map((s) => ({ note: s.note, sec: s.beat * q, vel: s.vel, holdSec: s.dur * q * 0.96, legato: true }));
  }

  /* Light left hands: heard, not shown (the on-screen octave has no keys that low).
     Each entry is [beat, note names, length in beats, velocity], on the same beat grid as its melody. */
  const SEMITONE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  const pitchFreq = (letter, alter, octave) => 440 * Math.pow(2, (12 * (octave + 1) + SEMITONE[letter] + alter - 69) / 12);

  function noteFreq(name) {
    const m = /^([A-Ga-g])(#|bb|b)?(-?\d)$/.exec(name);
    if (!m) return 0;
    return pitchFreq(m[1].toLowerCase(), m[2] === '#' ? 1 : m[2] === 'bb' ? -2 : m[2] === 'b' ? -1 : 0, Number(m[3]));
  }

  const leftHand = (rows, beatSec, secAt) => rows.reduce((steps, [beat, notes, dur, vel]) => steps.concat(
    notes.split(' ').map((note) => ({ note, sec: secAt ? secAt(beat) : beat * beatSec, vel, holdSec: dur * beatSec }))
  ), []);

  function buildFlyMeLeft() {
    // One chord a bar: the root on beat 1, then the third and seventh on beat 3 (jazz shell voicings)
    const q = 0.44;
    return leftHand([
      [0,     'A2',       3.6, 0.40], [2,     'G3 C4',  1.8, 0.29],  // Am7
      [4,     'D3',       3.6, 0.40], [6,     'F3 C4',  1.8, 0.29],  // Dm7
      [8,     'G2',       3.6, 0.40], [10,    'F3 B3',  1.8, 0.29],  // G7
      [12,    'C3',       3.6, 0.40], [14,    'E3 B3',  1.8, 0.29],  // Cmaj7
      [16,    'F2',       3.6, 0.40], [18,    'E3 A3',  1.8, 0.29],  // Fmaj7
      [20,    'B2',       3.6, 0.40], [22,    'D3 A3',  1.8, 0.29],  // Bm7b5
      [24,    'E3',       4.0, 0.38], [26,    'G#3 D4', 1.8, 0.27],  // E7
      [28,    'A2 E3 G3', 3.4, 0.30]                                 // Am7
    ], q);
  }

  function buildJustTheWayLeft() {
    // The rhythm of the published sheet's bass line (beat 1, just after it and held through
    // beat 2, then beats 3 and 4), but walking through each chord instead of repeating its
    // root: root, fifth, the third above, fifth. Chords: F, D minor, B flat, F.
    // Bar lines fall on beats 3, 7, 11... because the melody starts partway through a bar.
    const q = 60 / 109;
    const bar = (start, root, fifth, third) => [
      [start, root, 3.8, 0.44],          // the bass note rings under the whole bar
      [start + 0.5, fifth, 1.5, 0.33],
      [start + 2, third, 1, 0.35],
      [start + 3, fifth, 1, 0.32]
    ];
    return leftHand([
      [0, 'F2', 3, 0.4], [1, 'C3', 1, 0.32], [2, 'A3', 1, 0.33], // the end of the bar the melody enters in
      ...bar(3, 'F2', 'C3', 'A3'), ...bar(7, 'F2', 'C3', 'A3'),
      ...bar(11, 'D2', 'A2', 'F3'), ...bar(15, 'D2', 'A2', 'F3'),
      ...bar(19, 'Bb2', 'F3', 'D4'), ...bar(23, 'Bb2', 'F3', 'D4'),
      [27, 'F2', 3.6, 0.36], [27.1, 'C3', 3.5, 0.27], [27.2, 'A3', 3.4, 0.27] // the last chord, rolled
    ], q);
  }

  const SONGS = {
    lalaland: {
      title: "Mia & Sebastian's Theme",
      steps: buildLaLaLand(),
      left: buildLaLaLandLeft(),
      tone: { brightness: 1.25, hammer: 1.1 } // legato, opened up a little so it is not dull, with almost no knock
    },
    flymoon: {
      title: 'Fly Me to the Moon',
      steps: buildFlyMeToTheMoon(),
      left: buildFlyMeLeft(),
      tone: { brightness: 0.84, hammer: 0.65 } // still struck for the swing, but warmer and less glassy
    },
    justtheway: {
      title: 'Just the Way You Are',
      steps: buildJustTheWayYouAre(),
      left: buildJustTheWayLeft(),
      tone: { brightness: 1.25, hammer: 2.5 }
    }
  };

  /* ------------------------------------------------------------------------
     5. Sections and the piece engraved behind each one
        Every piece opens on its section's note.
        Voices are written as sounding pitches: "f#4:8" is F sharp 4, an eighth;
        "r:16" is a sixteenth rest; a trailing "." dots the value; [ ] beams;
        "d4+b4+g5:4" is a chord (parseVoice lists the rest). Notes were checked against
        the Mutopia Project and Humdrum editions of each score.
     ------------------------------------------------------------------------ */
  const bachPreludeBar = (a, b, c, d, e) => {
    const half = `[${a}:16 ${b}:16 ${c}:16 ${d}:16] [${e}:16 ${c}:16 ${d}:16 ${e}:16]`;
    return { t: `${half} ${half}` };
  };

  const ELISE_TURN = '[e5:16 d#5:16 e5:16 b4:16 d5:16 c5:16]';
  const ELISE_LH_A = '[a2:16 e3:16 a3:16] r:16 r:8';
  const ELISE_LH_E = '[e2:16 e3:16 g#3:16] r:16 r:8';

  const TURCA_LH = '[a3:8 c4+e4:8 c4+e4:8 c4+e4:8]';
  const TURCA_MARCH = 'g5:g a5:g [b5:8 f#5+a5:8 e5+g5:8 f#5+a5:8]';

  // Alberti bass: low, high, middle, high, as four beamed eighths
  const alberti = (low, high, mid) => `[${low}:8 ${high}:8 ${mid}:8 ${high}:8]`;

  const MOZART_PEDAL = '[g3:8 g3:8 g3:8 g3:8] [g3:8 g3:8 g3:8 g3:8]';

  // Paganini's theme bar: eighth, sixteenth rest, sixteenth, then four beamed sixteenths
  const paganiniBar = (first, second, run) =>
    `${first}:8 r:16 ${second}:16 [${run.split(' ').map((n) => `${n}:16`).join(' ')}]`;

  // The Blue Danube's left hand: bass note, then the chord twice
  const DANUBE_D = 'd3:4 a3+d4+f#4:4 a3+d4+f#4:4';
  const DANUBE_E = 'e3:4 a3+c#4+g4:4 a3+c#4+g4:4';
  const DANUBE_A = 'a2:4 a3+c#4+g4:4 a3+c#4+g4:4';

  const PIECES = {
    bachPrelude: {
      title: 'J. S. Bach · Prelude in C major, BWV 846',
      mark: 'Praeludium',
      bpm: 66, // quarter notes a minute for the play button
      key: 0,
      time: ['4', '4'],
      systems: [
        [bachPreludeBar('c4', 'e4', 'g4', 'c5', 'e5'), bachPreludeBar('c4', 'd4', 'a4', 'd5', 'f5')],
        [bachPreludeBar('b3', 'd4', 'g4', 'd5', 'f5'), bachPreludeBar('c4', 'e4', 'g4', 'c5', 'e5')],
        [bachPreludeBar('c4', 'e4', 'a4', 'e5', 'a5'), bachPreludeBar('c4', 'd4', 'f#4', 'a4', 'd5')]
      ]
    },
    blueDanube: {
      title: 'J. Strauss II · The Blue Danube, Op. 314',
      mark: 'Tempo di valse',
      bpm: 168, // quarter notes a minute for the play button
      key: 2,
      time: ['3', '4'],
      // Waltz No. 1 from the Peters piano solo. The tune opens alone in the right hand on D;
      // the held notes under the high chords are a second voice (t2).
      systems: [
        [
          { t: 'd4:4 f#4:4 a4:4' },
          { t: 'r:4 r:4 a4:g f#5+a5:4', t2: 'a4:2.~', b: DANUBE_D },
          { t: 'f#5+a5:4 r:4 a4:g d5+f#5:4', t2: 'a4:2.~', b: DANUBE_D },
          { t: 'd5+f#5:4 r:4 d4:4', t2: 'a4:4', b: 'd3:4 f#3+a3+d4:4 f#3+a3:4' }
        ],
        [
          { t: 'd4:4 f#4:4 a4:4', b: 'd3:4 a3+d4:4 a3+d4+f#4:4' },
          { t: 'r:4 r:4 a4:g g5+a5:4', t2: 'g4+a4:2.~', b: DANUBE_E },
          { t: 'g5+a5:4 r:4 a4:g c#5+g5:4', t2: 'g4+a4:2.~', b: DANUBE_E },
          { t: 'c#5+g5:4 r:4 c#4:4', t2: 'g4+a4:4', b: 'e3:4 g3+a3+c#4:4 g3+a3:4' }
        ],
        [
          { t: 'c#4:4 e4:4 b4:4', b: 'e3:4 g3+a3+c#4:4 g3+a3+c#4:4' },
          { t: 'r:4 r:4 c#5:g g5+b5:4', t2: 'b4:2.~', b: DANUBE_A },
          { t: 'g5+b5:4 r:4 c#5:g c#5+g5:4', t2: 'b4:2.~', b: DANUBE_A },
          { t: 'c#5+g5:4 r:4 c#4:4', t2: 'b4:4', b: 'a2:4 g3+a3+c#4:4 g3+a3:4' }
        ]
      ]
    },
    furElise: {
      title: 'L. van Beethoven · Für Elise, WoO 59',
      mark: 'Poco moto',
      bpm: 62, // quarter notes a minute for the play button
      key: 0,
      time: ['3', '8'],
      systems: [
        [
          { t: '[e5:16 d#5:16]', b: 'r:8' },
          { t: ELISE_TURN },
          { t: 'a4:8 r:16 [c4:16 e4:16 a4:16]', b: ELISE_LH_A },
          { t: 'b4:8 r:16 [e4:16 g#4:16 b4:16]', b: ELISE_LH_E }
        ],
        [
          { t: 'c5:8 r:16 [e4:16 e5:16 d#5:16]', b: ELISE_LH_A },
          { t: ELISE_TURN },
          { t: 'a4:8 r:16 [c4:16 e4:16 a4:16]', b: ELISE_LH_A }
        ],
        [
          { t: 'b4:8 r:16 [e4:16 c5:16 b4:16]', b: ELISE_LH_E },
          { t: 'a4:4', b: '[a2:16 e3:16 a3:16] r:16' }
        ]
      ]
    },
    clairDeLune: {
      title: 'C. Debussy · Clair de lune',
      mark: 'Andante très expressif',
      bpm: 66, // quarter notes a minute for the play button
      // Played legato with the pedal down: each note eases in, is held into the next, and rings on
      touch: { attackSec: 0.08, overlap: 1.4, releaseSec: 2.8, brightness: 0.8 },
      // Très expressif: the opening lingers, the middle moves forward a little and the phrase
      // settles again; it swells gently toward the third bar; and the top line sings over the
      // notes beneath it, with the left hand quieter still.
      expression: {
        rubato: [1.12, 1.03, 0.96, 1.02, 1.1],
        dynamics: [0.8, 0.9, 1.05, 0.94, 0.82],
        voices: { t: 0.52, t2: 0.3, b: 0.3, b2: 0.26 },
        inner: 0.68
      },
      key: -5,
      time: ['9', '8'],
      // Both staves are in the treble clef here. The left hand's F and A flat sound an eighth
      // earlier, but the lit note is the right hand's F, up on the staff that stays in view
      keynoteHead: 'low',
      systems: [
        {
          lowerClef: 'treble',
          bars: [
            { t: 'r:8 r:8 f5+ab5:8~ f5+ab5:4. db5+f5:4.~', b: 'r:8 f4+ab4:4~ f4+ab4:2.' },
            { t: '[db5+f5:8 c5+eb5:8 db5+f5:8] c5+eb5:2.~', b: 'gb4+bbb4:2.~ gb4+bbb4:4.' }
          ]
        },
        {
          lowerClef: 'treble',
          bars: [
            {
              t: '[c5+eb5:8 bb4+db5:8 c5+eb5:8] [db5:8d f5:8d~] [f5:8d db5:8d~]',
              t2: 's:4. bb4:2.~',
              b: 'f4+ab4:2.~ f4+ab4:4.'
            },
            { t: '[db5:8 ab4+c5:8 bb4+db5:8] ab4+c5~:2.', t2: 'bb4:8', b: 'eb4+gb4:2.~ eb4+gb4:4.' }
          ]
        },
        {
          lowerClef: 'treble',
          bars: [
            {
              t: '[c5:8 bb4:8 c5:8] [bb4:8 eb5:8 bb4:8] [ab4:8 bb4:8 ab4:8]',
              t2: 'gb4:2. gb4:4.',
              b: 'eb4:2. eb4:4.',
              b2: 'db4:2. c4:4.'
            }
          ]
        }
      ]
    },
    eineKleine: {
      title: 'W. A. Mozart · Eine kleine Nachtmusik, K. 525',
      mark: 'Allegro',
      bpm: 126, // quarter notes a minute for the play button
      key: 1,
      time: ['4', '4'],
      // Violin I on the upper staff, cello and bass on the lower
      systems: [
        [
          { t: 'd4+b4+g5:4 r:8 d5:8 g5:4 r:8 d5:8', b: 'g3:4 r:8 d3:8 g3:4 r:8 d3:8' },
          { t: '[g5:8 d5:8 g5:8 b5:8] d6:4 r:4', b: '[g3:8 d3:8 g3:8 b3:8] d4:4 r:4' }
        ],
        [
          { t: 'c6:4 r:8 a5:8 c6:4 r:8 a5:8', b: 'c4:4 r:8 a3:8 c4:4 r:8 a3:8' },
          { t: '[c6:8 a5:8 f#5:8 a5:8] d5:4 r:4', b: '[c4:8 a3:8 f#3:8 a3:8] d3:4 r:4' }
        ],
        [
          { t: 'd4+b4+g5:8 r:8 g5:4. [b5:8 a5:8 g5:8]', b: MOZART_PEDAL },
          { t: '[g5:8 f#5:8] f#5:4. [a5:8 c6:8 f#5:8]', b: MOZART_PEDAL }
        ]
      ]
    },
    paganini24: {
      title: 'N. Paganini · Caprice No. 24 in A minor',
      mark: 'Tema · Quasi presto',
      bpm: 96, // quarter notes a minute for the play button
      key: 0,
      time: ['2', '4'],
      systems: [
        [
          { t: paganiniBar('a4', 'a4', 'a4 c5 b4 a4') },
          { t: paganiniBar('e5', 'e4', 'e4 g#4 f#4 e4') },
          { t: paganiniBar('a4', 'a4', 'a4 c5 b4 a4') },
          { t: 'e5:4 e4:8 r:8' }
        ],
        [
          { t: paganiniBar('a5', 'a5', 'a5 bb5 a5 g5') },
          { t: paganiniBar('f5', 'd5', 'd5 f5 e5 d5') },
          { t: paganiniBar('g5', 'g5', 'g5 a5 g5 f5') },
          { t: paganiniBar('e5', 'c5', 'c5 e5 d5 c5') }
        ],
        [
          { t: paganiniBar('f5', 'b4', 'b4 d5 c5 b4') },
          { t: paganiniBar('e5', 'a4', 'a4 c5 b4 a4') },
          { t: paganiniBar('f4', 'd#5', 'e4 e5 d5 b4') },
          { t: 'a4:4 a3:8 r:8' }
        ]
      ]
    },
    allaTurca: {
      title: 'W. A. Mozart · Rondo alla turca, K. 331',
      mark: 'Alla turca · Allegretto',
      bpm: 120, // quarter notes a minute for the play button
      key: 0,
      time: ['2', '4'],
      systems: [
        [
          { t: '[b4:16 a4:16 g#4:16 a4:16]', b: 'r:4' },
          { t: 'c5:8 r:8 [d5:16 c5:16 b4:16 c5:16]', b: TURCA_LH },
          { t: 'e5:8 r:8 [f5:16 e5:16 d#5:16 e5:16]', b: TURCA_LH }
        ],
        [
          { t: '[b5:16 a5:16 g#5:16 a5:16] [b5:16 a5:16 g#5:16 a5:16]', b: '[a3:8 c4+e4:8 a3:8 c4+e4:8]' },
          { t: 'c6:4 [a5:8 c6:8]', b: TURCA_LH }
        ],
        [
          { t: TURCA_MARCH, b: '[e3:8 b3+e4:8 b3+e4:8 b3+e4:8]' },
          { t: TURCA_MARCH, b: '[e3:8 b3+e4:8 b3+e4:8 b3+e4:8]' },
          { t: 'g5:g a5:g [b5:8 f#5+a5:8 e5+g5:8 d#5+f#5:8]', b: '[e3:8 b3+e4:8 b2:8 b3:8]' },
          { t: 'e5:4', b: 'e3:4' }
        ]
      ]
    },
    sonataFacile: {
      title: 'W. A. Mozart · Sonata in C major, K. 545',
      mark: 'Allegro',
      bpm: 126, // quarter notes a minute for the play button
      key: 0,
      time: ['4', '4'],
      // The left hand starts in the treble clef and drops to the bass clef in bar 5
      systems: [
        {
          lowerClef: 'treble',
          bars: [
            { t: 'c5:2 e5:4 g5:4', b: `${alberti('c4', 'g4', 'e4')} ${alberti('c4', 'g4', 'e4')}` },
            { t: 'b4:4. [c5:16 d5:16] c5:4 r:4', b: `${alberti('d4', 'g4', 'f4')} ${alberti('c4', 'g4', 'e4')}` }
          ]
        },
        {
          lowerClef: 'treble',
          bars: [
            { t: 'a5:2 g5:4 c6:4', b: `${alberti('c4', 'a4', 'f4')} ${alberti('c4', 'g4', 'e4')}` },
            { t: 'g5:4 [f5:8^ e5:16 f5:16] e5:4 r:4', b: `${alberti('b3', 'g4', 'd4')} ${alberti('c4', 'g4', 'e4')}` }
          ]
        },
        {
          lowerClef: 'treble',
          bars: [
            {
              t: '[a4:8 b4:16 c5:16] [d5:16 e5:16 f5:16 g5:16] [a5:16 g5:16 f5:16 e5:16] [d5:16 c5:16 b4:16 a4:16]',
              b: 'f4:4 r:4 r:4 !bass f3+c4:4'
            },
            {
              t: '[g4:8 a4:16 b4:16] [c5:16 d5:16 e5:16 f5:16] [g5:16 f5:16 e5:16 d5:16] [c5:16 b4:16 a4:16 g4:16]',
              b: 'e3+c4:4 r:4 r:4 e3+c4:4'
            }
          ]
        }
      ]
    }
  };

  const SECTION_META = {
    overture:   { note: 'C', title: 'Overture',   piece: 'bachPrelude' },
    stage:      { note: 'D', title: 'Stage',      piece: 'blueDanube' },
    repertoire: { note: 'E', title: 'Repertoire', piece: 'furElise' },
    etudes:     { note: 'F', title: 'Etudes',     piece: 'clairDeLune' },
    roots:      { note: 'G', title: 'Roots',      piece: 'eineKleine' },
    encore:     { note: 'A', title: 'Encore',     piece: 'paganini24' },
    rehearsal:  { note: 'B', title: 'Rehearsal',  piece: 'allaTurca' },
    coda:       { note: 'C', title: 'Coda',       piece: 'sonataFacile' }
  };

  /* ------------------------------------------------------------------------
     6. Sheet-Music Engraver (grand staff, one voice per staff)
     ------------------------------------------------------------------------ */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const STAFF_STEP = 5.5; // half a staff space
  const TREBLE_BOTTOM_STEP = 4 * 7 + 2; // E4 sits on the bottom treble line
  const BASS_BOTTOM_STEP = 2 * 7 + 4;   // G2 sits on the bottom bass line
  const LETTER_STEP = { c: 0, d: 1, e: 2, f: 3, g: 4, a: 5, b: 6 };
  const SHARP_ORDER = ['f', 'c', 'g', 'd', 'a', 'e', 'b'];
  const FLAT_ORDER = ['b', 'e', 'a', 'd', 'g', 'c', 'f'];
  // Key-signature positions in steps above the bottom treble line (bass sits two lower)
  const SHARP_POS = [8, 5, 9, 6, 3, 7, 4];
  const FLAT_POS = [4, 7, 3, 6, 2, 5, 1];

  const BRACE_PATH = 'M 42 0 C 25 10, 31 52, 16 67 C 31 82, 25 124, 42 134 C 31 121, 36 82, 23 67 C 36 52, 31 13, 42 0 Z';
  const TREBLE_CLEF_PATH = 'M 24 96 C 24 104, 14 106, 12 99 C 10 93, 18 89, 21 94 C 17 95, 16 100, 20 100 C 22 100, 22 96, 22 91 L 22 14 C 22 4, 32 2, 35 12 C 38 22, 26 35, 14 48 C 4 59, 4 76, 19 81 C 33 85, 42 74, 40 62 C 38 50, 25 46, 18 55 C 13 61, 16 70, 24 72 C 20 73, 12 67, 14 57 C 17 44, 36 42, 43 56 C 48 68, 40 86, 22 85 L 24 96 Z';
  const BASS_CLEF_PATH = 'M 12 18 C 12 10, 20 5, 29 7 C 39 9, 43 20, 38 31 C 33 43, 20 52, 9 57 C 18 50, 29 41, 33 29 C 36 19, 32 11, 25 11 C 19 11, 17 15, 20 17 C 23 19, 22 24, 17 24 C 13 24, 12 21, 12 18 Z';

  function svgEl(name, attrs, parent) {
    const node = document.createElementNS(SVG_NS, name);
    Object.keys(attrs || {}).forEach((k) => node.setAttribute(k, attrs[k]));
    if (parent) parent.appendChild(node);
    return node;
  }

  const inkLine = (g, x1, y1, x2, y2, width) =>
    svgEl('line', Object.assign({ x1, y1, x2, y2, class: 'ink-line' }, width ? { style: `stroke-width:${width}` } : {}), g);

  const inkPoly = (g, pts) => svgEl('polygon', { points: pts.map((p) => p.join(',')).join(' ') }, g);

  const SHEET_SYSTEMS = [
    { sel: '.sheet-system-top', treble: 50, bass: 140, xEnd: 1206 },
    { sel: '.sheet-system-mid', treble: 20, bass: 110, xEnd: 1206 },
    { sel: '.sheet-system-bottom', treble: 22, bass: 112, xEnd: 1198, final: true }
  ]
    .map((cfg) => Object.assign(cfg, { svg: document.querySelector(cfg.sel) }))
    .filter((cfg) => cfg.svg);

  // Where every engraved notehead sits, keyed "bar:voice:event" (filled in by the engraver)
  const scoreMarks = new Map();

  let staffMarkEl = null;
  let staffTitleEl = null;

  // Staves, brace and end barlines are the same for every piece: draw them once
  function buildStaffScaffold() {
    SHEET_SYSTEMS.forEach((cfg, index) => {
      const svg = cfg.svg;
      const bottom = cfg.bass + 44;

      if (index === 0) {
        staffMarkEl = svgEl('text', { x: 50, y: 9, class: 'staff-tempo-mark' }, svg);
        staffTitleEl = svgEl('text', { x: 1216, y: 9, class: 'staff-title-mark' }, svg);
      }

      svgEl('path', { d: BRACE_PATH, class: 'staff-glyph', transform: `translate(0, ${cfg.treble})` }, svg);
      svgEl('line', { x1: 48, y1: cfg.treble, x2: 48, y2: bottom, class: 'staff-barline' }, svg);

      [cfg.treble, cfg.bass].forEach((top) => {
        for (let i = 0; i < 5; i++) {
          svgEl('line', { x1: 48, y1: top + i * 11, x2: 1216, y2: top + i * 11, class: 'staff-line' }, svg);
        }
      });

      if (cfg.final) {
        svgEl('line', { x1: 1209, y1: cfg.treble, x2: 1209, y2: bottom, class: 'staff-barline' }, svg);
        svgEl('line', { x1: 1216, y1: cfg.treble, x2: 1216, y2: bottom, class: 'staff-double-bar' }, svg);
      } else {
        svgEl('line', { x1: 1216, y1: cfg.treble, x2: 1216, y2: bottom, class: 'staff-barline' }, svg);
      }

      cfg.layer = svgEl('g', { class: 'score-layer' }, svg);
    });
  }

  // Token grammar, one voice per string:
  //   c4:8        note (pitch : value), sounding pitch; "#", "b" or "bb" after the letter
  //   d4+b4+g5:4  chord        r:8  rest        s:4.  invisible spacer
  //   :4.  dotted   :8d  duplet (two in the time of three)   :g  grace note
  //   ~ after a note ties it to the next one (after one pitch of a chord, only that pitch);
  //   ^ after a note adds a trill
  //   [ ... ]  beam group      !bass / !treble  change clef mid-staff
  function parseVoice(src) {
    const events = [];
    let pos = 0;
    let beam = null;
    let beamCount = 0;

    (src || '').trim().split(/\s+/).filter(Boolean).forEach((raw) => {
      let tok = raw;
      if (tok === '!bass' || tok === '!treble') {
        events.push({ pos, units: 0, clef: tok.slice(1) });
        return;
      }
      if (tok.startsWith('[')) {
        beam = ++beamCount;
        tok = tok.slice(1);
      }
      const closes = tok.endsWith(']');
      if (closes) tok = tok.slice(0, -1);

      const m = /^(r|s|[a-g](?:#|bb|b)?\d~?(?:\+[a-g](?:#|bb|b)?\d~?)*):(g|\d+)(\.)?(d)?([~^]*)$/.exec(tok);
      if (!m) return;

      const grace = m[2] === 'g';
      const den = grace ? 8 : Number(m[2]);
      // Length in sixteenths; a duplet eighth lasts a dotted eighth, a grace note takes no time
      const units = grace ? 0 : (16 / den) * (m[3] ? 1.5 : 1) * (m[4] ? 1.5 : 1);
      const ev = {
        pos, units, den, grace,
        dotted: Boolean(m[3]),
        duplet: Boolean(m[4]),
        tied: m[5].includes('~'),
        trill: m[5].includes('^'),
        rest: m[1] === 'r',
        spacer: m[1] === 's',
        beam: grace ? null : beam
      };
      if (!ev.rest && !ev.spacer) {
        ev.heads = m[1].split('+').map((name) => {
          const p = /^([a-g])(#|bb|b)?(\d)(~?)$/.exec(name);
          return {
            tied: ev.tied || p[4] === '~',
            letter: p[1],
            alter: p[2] === '#' ? 1 : p[2] === 'bb' ? -2 : p[2] === 'b' ? -1 : 0,
            octave: Number(p[3]),
            step: Number(p[3]) * 7 + LETTER_STEP[p[1]]
          };
        }).sort((h1, h2) => h1.step - h2.step);
        ev.tied = ev.heads.some((h) => h.tied);
      }
      events.push(ev);
      pos += units;
      if (closes) beam = null;
    });

    return { events, units: pos };
  }

  function drawSharp(g, x, y) {
    inkLine(g, x - 2.3, y - 9.5, x - 2.3, y + 10.5, 1.2);
    inkLine(g, x + 2.3, y - 10.5, x + 2.3, y + 9.5, 1.2);
    [y - 3.2, y + 3.2].forEach((cy) => {
      inkPoly(g, [[x - 5.2, cy + 0.1], [x + 5.2, cy - 2.9], [x + 5.2, cy - 0.1], [x - 5.2, cy + 2.9]]);
    });
  }

  function drawFlat(g, x, y) {
    inkLine(g, x - 3, y - 14, x - 3, y + 4.6, 1.3);
    svgEl('path', {
      d: `M ${x - 3} ${y - 2.4} C ${x + 2} ${y - 6.8}, ${x + 6.8} ${y - 2.4}, ${x - 3} ${y + 4.6}`,
      class: 'ink-open',
      style: 'stroke-width:1.7'
    }, g);
  }

  function drawNatural(g, x, y) {
    inkLine(g, x - 2.6, y - 10, x - 2.6, y + 4.3, 1.2);
    inkLine(g, x + 2.6, y - 4.3, x + 2.6, y + 10, 1.2);
    [y - 3, y + 3].forEach((cy) => {
      inkPoly(g, [[x - 2.6, cy - 0.5], [x + 2.6, cy - 2.1], [x + 2.6, cy + 0.5], [x - 2.6, cy + 2.1]]);
    });
  }

  function drawClef(g, kind, staffTop, x = 0, scale = 1) {
    // Shrinks around the staff's middle line, for clef changes inside a bar
    const group = scale === 1 && !x
      ? g
      : svgEl('g', { transform: `translate(${x} ${(staffTop + 22) * (1 - scale)}) scale(${scale})` }, g);
    if (kind === 'treble') {
      svgEl('path', { d: TREBLE_CLEF_PATH, transform: `translate(55, ${staffTop - 20}) scale(0.84)` }, group);
      return;
    }
    const clef = svgEl('g', { transform: `translate(57, ${staffTop - 3}) scale(0.82)` }, group);
    svgEl('path', { d: BASS_CLEF_PATH }, clef);
    svgEl('circle', { cx: 47, cy: 12, r: 2.6 }, clef);
    svgEl('circle', { cx: 47, cy: 24, r: 2.6 }, clef);
  }

  function drawAccidental(g, x, y, alter) {
    if (alter > 0) {
      drawSharp(g, x, y);
    } else if (alter === -2) {
      drawFlat(g, x - 8, y);
      drawFlat(g, x + 1, y);
    } else if (alter < 0) {
      drawFlat(g, x, y);
    } else {
      drawNatural(g, x, y);
    }
  }

  function drawRest(g, x, staffTop, den) {
    const mid = staffTop + 22;
    if (den <= 1) {
      svgEl('rect', { x: x - 8, y: staffTop + 11, width: 16, height: 5.5 }, g);
    } else if (den === 2) {
      svgEl('rect', { x: x - 8, y: mid - 5.5, width: 16, height: 5.5 }, g);
    } else if (den === 4) {
      svgEl('path', {
        d: `M ${x - 3} ${mid - 15} L ${x + 3.5} ${mid - 7} L ${x - 2.5} ${mid} L ${x + 3} ${mid + 7} C ${x - 3} ${mid + 4.5}, ${x - 6} ${mid + 10}, ${x - 0.5} ${mid + 14}`,
        class: 'ink-line',
        style: 'stroke-width:2.6;stroke-linejoin:round'
      }, g);
    } else {
      svgEl('circle', { cx: x - 3.2, cy: mid - 3.5, r: 2.4 }, g);
      const foot = den >= 16 ? mid + 15.5 : mid + 10.5;
      svgEl('path', {
        d: `M ${x - 3} ${mid - 2.6} Q ${x + 1.5} ${mid - 1.5} ${x + 4.8} ${mid - 5.6} L ${x - (den >= 16 ? 1.8 : 0.4)} ${foot}`,
        class: 'ink-line',
        style: 'stroke-width:1.5'
      }, g);
      if (den >= 16) {
        svgEl('circle', { cx: x - 5, cy: mid + 2, r: 2.2 }, g);
        svgEl('path', {
          d: `M ${x - 4.8} ${mid + 2.9} Q ${x - 0.8} ${mid + 4} ${x + 2.7} ${mid}`,
          class: 'ink-line',
          style: 'stroke-width:1.5'
        }, g);
      }
    }
  }

  function drawFlags(g, sx, tip, up, count) {
    const s = up ? 1 : -1;
    for (let i = 0; i < count; i++) {
      const t = tip + s * i * 7.5;
      svgEl('path', {
        d: `M ${sx} ${t} C ${sx + 1.5} ${t + s * 7.5}, ${sx + 11.5} ${t + s * 10}, ${sx + 8.5} ${t + s * 22} C ${sx + 9.8} ${t + s * 15}, ${sx + 5} ${t + s * 11}, ${sx} ${t + s * 9.5} Z`
      }, g);
    }
  }

  const STEM_X = 5.8;

  // A stem leaves the head nearest its tip-less end and runs past the far head (they differ only in chords)
  const stemStartY = (n, up) => (up ? n.lo.y : n.hi.y);
  const stemReachY = (n, up) => (up ? n.hi.y : n.lo.y);

  function drawSingleStem(g, n, forceUp) {
    if (n.den <= 1) return;
    const up = forceUp == null ? n.rel < 4 : forceUp;
    const dir = up ? -1 : 1;
    const sx = n.x + (up ? STEM_X : -STEM_X);
    const tip = stemReachY(n, up) + dir * (n.den >= 16 ? 36 : 31);
    inkLine(g, sx, stemStartY(n, up) + dir * 1.5, sx, tip);
    if (n.den >= 8) drawFlags(g, sx, tip, up, n.den >= 16 ? 2 : 1);
    n.stemUp = up;
  }

  function drawBeamGroup(g, notes, forceUp) {
    if (notes.length < 2) {
      drawSingleStem(g, notes[0], forceUp);
      return;
    }

    // Stems point away from whichever note sits furthest from the middle line
    let far = notes[0];
    notes.forEach((n) => {
      if (Math.abs(n.rel - 4) > Math.abs(far.rel - 4)) far = n;
    });
    const up = forceUp == null ? far.rel < 4 : forceUp;
    const dir = up ? -1 : 1;
    const sxOf = (n) => n.x + (up ? STEM_X : -STEM_X);

    const first = notes[0];
    const last = notes[notes.length - 1];
    const x1 = sxOf(first);
    const x2 = sxOf(last);
    const slope = Math.max(-9, Math.min(9, (stemReachY(last, up) - stemReachY(first, up)) * 0.5)) / (x2 - x1);
    let base = stemReachY(first, up) + dir * 31;
    const lineAt = (x) => base + slope * (x - x1);

    // Slide the beam out until the shortest stem is still a comfortable length
    let shift = 0;
    notes.forEach((n) => {
      const short = (stemReachY(n, up) + dir * 25 - lineAt(sxOf(n))) * dir;
      if (short > shift) shift = short;
    });
    base += dir * shift;

    notes.forEach((n) => {
      inkLine(g, sxOf(n), stemStartY(n, up) + dir * 1.5, sxOf(n), lineAt(sxOf(n)));
      n.stemUp = up;
    });

    const thick = -dir * 4.4;
    const beam = (xa, xb, offset) => inkPoly(g, [
      [xa, lineAt(xa) + offset],
      [xb, lineAt(xb) + offset],
      [xb, lineAt(xb) + offset + thick],
      [xa, lineAt(xa) + offset + thick]
    ]);

    beam(x1 - 0.65, x2 + 0.65, 0);

    // Second beam across each run of sixteenths; a lone sixteenth gets a stub
    const second = -dir * 7.3;
    let i = 0;
    while (i < notes.length) {
      if (notes[i].den < 16) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < notes.length && notes[j + 1].den >= 16) j++;
      if (j > i) {
        beam(sxOf(notes[i]) - 0.65, sxOf(notes[j]) + 0.65, second);
      } else if (i > 0) {
        beam(sxOf(notes[i]) - 9, sxOf(notes[i]) + 0.65, second);
      } else {
        beam(sxOf(notes[i]) - 0.65, sxOf(notes[i]) + 9, second);
      }
      i = j + 1;
    }

    // A duplet is marked with a small 2 outside the beam
    if (notes.every((n) => n.duplet)) {
      const mx = (x1 + x2) / 2;
      svgEl('text', { x: mx, y: lineAt(mx) + dir * 8 + 4.5, class: 'ink-mark' }, g).textContent = '2';
    }
  }

  // Grace notes: small heads on one little beam, tucked in before the note they lead to
  function drawGraces(g, graces, x, lineY) {
    const xs = graces.map((_, i) => x - 14 - (graces.length - 1 - i) * 9.5);
    const tips = [];
    graces.forEach((gr, i) => {
      const y = lineY(gr.heads[0].rel);
      svgEl('ellipse', { cx: xs[i], cy: y, rx: 3.9, ry: 2.8, transform: `rotate(-18 ${xs[i]} ${y})` }, g);
      inkLine(g, xs[i] + 3.5, y - 1, xs[i] + 3.5, y - 19, 1);
      tips.push([xs[i] + 3.5, y - 19]);
    });
    if (tips.length > 1) {
      const a = tips[0];
      const b = tips[tips.length - 1];
      inkPoly(g, [[a[0] - 0.5, a[1]], [b[0] + 0.5, b[1]], [b[0] + 0.5, b[1] + 2.6], [a[0] - 0.5, a[1] + 2.6]]);
    } else {
      drawFlags(g, tips[0][0], tips[0][1], true, 1);
    }
  }

  // A tie is a shallow arc between two heads of the same pitch, bowing away from the stem
  function drawTie(g, x1, x2, y, below) {
    const bow = below ? 7 : -7;
    const y0 = y + (below ? 5.5 : -5.5);
    svgEl('path', {
      d: `M ${x1} ${y0} Q ${(x1 + x2) / 2} ${y0 + bow} ${x2} ${y0}`,
      class: 'ink-line',
      style: 'stroke-width:1.5'
    }, g);
  }

  // staff: { top, bottomStep, voices: { name: { tie } } } is shared along a system so clef
  // changes and ties carry from bar to bar
  function engraveVoice(ink, keyG, voice, staff, name, xOf, keyAlter, opts) {
    const accState = opts.accState;
    const beams = new Map();
    const state = staff.voices[name] || (staff.voices[name] = { tie: null });
    const lineY = (rel) => staff.top + 44 - rel * STAFF_STEP;
    let keynotePending = opts.lightFirstNote;
    let graces = [];

    voice.events.forEach((ev, evIndex) => {
      if (ev.clef) {
        staff.bottomStep = ev.clef === 'treble' ? TREBLE_BOTTOM_STEP : BASS_BOTTOM_STEP;
        drawClef(ink, ev.clef, staff.top, xOf(ev.pos) - 86, 0.68);
        return;
      }

      let x = xOf(ev.pos);
      if (ev.spacer) return;
      if (ev.rest) {
        // With two voices on a staff, each voice's rests move to its own side
        drawRest(ink, x, staff.top + (opts.forceUp === true ? -16.5 : opts.forceUp === false ? 16.5 : 0), ev.den);
        return;
      }

      ev.heads.forEach((head) => {
        head.rel = head.step - staff.bottomStep;
        head.y = lineY(head.rel);
      });
      if (ev.grace) {
        graces.push(ev);
        return;
      }

      // A lower voice a step away from the upper voice's note sits just to its right
      const taken = opts.occupied && opts.occupied.get(ev.pos);
      if (taken && ev.heads.some((h) => taken.some((step) => Math.abs(step - h.step) === 1))) x += 13;
      if (opts.claim) opts.claim.set(ev.pos, ev.heads.map((h) => h.step));

      const isKeynote = keynotePending;
      keynotePending = false;
      ev.x = x;

      if (graces.length) {
        drawGraces(ink, graces, x, lineY);
        graces = [];
      }

      ev.lo = ev.heads[0];
      ev.hi = ev.heads[ev.heads.length - 1];
      // Stem direction follows the head furthest from the middle line (a tie goes down)
      ev.rel = Math.abs(ev.hi.rel - 4) >= Math.abs(ev.lo.rel - 4) ? ev.hi.rel : ev.lo.rel;
      const litIndex = isKeynote ? (opts.lightLowHead ? 0 : ev.heads.length - 1) : -1;

      // Two notes a step apart cannot share a column: with the stem up the upper one moves to the
      // right of the stem, with the stem down the lower one moves to the left
      const stemGoesUp = opts.forceUp == null ? ev.rel < 4 : opts.forceUp;
      ev.heads.forEach((head) => { head.dx = 0; });
      for (let k = 1; k < ev.heads.length; k++) {
        if (ev.heads[k].step - ev.heads[k - 1].step !== 1 || ev.heads[k - 1].dx) continue;
        if (stemGoesUp) ev.heads[k].dx = 12.4;
        else ev.heads[k - 1].dx = -12.4;
      }
      const accShift = ev.heads.some((h) => h.dx < 0) ? 12.4 : 0;
      const dotShift = ev.heads.some((h) => h.dx > 0) ? 12.4 : 0;

      ev.heads.forEach((head, index) => {
        const lit = index === litIndex;
        const hx = x + head.dx;

        // Remember where this notehead sits, so it can glow when the piece is played
        const markId = `${opts.barIndex}:${name}:${evIndex}`;
        if (!scoreMarks.has(markId)) scoreMarks.set(markId, []);
        scoreMarks.get(markId).push({ x: hx, y: head.y, g: keyG });
        const headG = lit ? keyG : ink;

        const pitchKey = head.letter + head.octave;
        const current = pitchKey in accState ? accState[pitchKey] : (keyAlter[head.letter] || 0);
        const arrivesTied = state.tie && state.tie.steps.includes(head.step);
        if (head.alter !== current && !arrivesTied) {
          drawAccidental(ink, x - 15.5 - accShift - (head.alter === -2 ? 3 : 0), head.y, head.alter);
        }
        accState[pitchKey] = head.alter;

        if (lit) svgEl('circle', { cx: hx, cy: head.y, r: 20, class: 'keynote-halo' }, keyG);

        if (ev.den <= 1) {
          svgEl('ellipse', { cx: hx, cy: head.y, rx: 7.2, ry: 4.6, class: 'ink-open' }, headG);
        } else if (ev.den === 2) {
          svgEl('ellipse', { cx: hx, cy: head.y, rx: 6, ry: 4.2, transform: `rotate(-18 ${hx} ${head.y})`, class: 'ink-open' }, headG);
        } else {
          svgEl('ellipse', { cx: hx, cy: head.y, rx: 6.3, ry: 4.5, transform: `rotate(-18 ${hx} ${head.y})` }, headG);
        }

        if (ev.dotted) {
          svgEl('circle', { cx: x + 11.5 + dotShift, cy: head.y - (head.rel % 2 === 0 ? 2.75 : 0), r: 1.8 }, headG);
        }
      });

      for (let r = -2; r >= ev.lo.rel; r -= 2) inkLine(ink, x - 10.5, lineY(r), x + 10.5, lineY(r));
      for (let r = 10; r <= ev.hi.rel; r += 2) inkLine(ink, x - 10.5, lineY(r), x + 10.5, lineY(r));

      if (ev.beam) {
        if (!beams.has(ev.beam)) beams.set(ev.beam, []);
        beams.get(ev.beam).push(ev);
      } else {
        drawSingleStem(ink, ev, opts.forceUp);
      }

      if (ev.trill) {
        svgEl('text', { x, y: Math.min(ev.hi.y - 40, staff.top - 8), class: 'ink-mark' }, ink).textContent = 'tr';
      }

      // Close a tie arriving at this note, then open one if this note is tied onward
      const tieBelow = (head, n) => (n.heads.length > 1 ? head === n.lo : opts.forceUp == null ? n.rel < 4 : opts.forceUp);
      if (state.tie) {
        const from = state.tie;
        ev.heads.forEach((head) => {
          if (!from.steps.includes(head.step)) return;
          // from.x is null when the tie started on the system above
          drawTie(ink, from.x == null ? x - 30 : from.x + 9, x - 9, head.y, tieBelow(head, ev));
        });
        state.tie = null;
      }
      if (ev.tied) {
        state.tie = { x, steps: ev.heads.filter((h) => h.tied).map((h) => h.step), ev };
      }
    });

    beams.forEach((notes) => drawBeamGroup(ink, notes, opts.forceUp));
  }

  // carry: ties still open at the end of the previous system, by staff and voice
  function engraveSystem(cfg, piece, system, isFirstSystem, carry) {
    const layer = cfg.layer;
    layer.textContent = '';
    const measures = Array.isArray(system) ? system : (system && system.bars) || [];
    const lowerIsTreble = Boolean(system && system.lowerClef === 'treble');

    const ink = svgEl('g', { class: 'score-ink' }, layer);
    const keyG = svgEl('g', { class: 'score-keynote' }, layer);
    const staffTops = [cfg.treble, cfg.bass];

    drawClef(ink, 'treble', cfg.treble);
    drawClef(ink, lowerIsTreble ? 'treble' : 'bass', cfg.bass);
    if (!measures.length) return;

    // Key signature on every system
    const count = Math.abs(piece.key);
    const sharp = piece.key > 0;
    const order = sharp ? SHARP_ORDER : FLAT_ORDER;
    const slots = sharp ? SHARP_POS : FLAT_POS;
    const keyAlter = {};
    for (let i = 0; i < count; i++) {
      keyAlter[order[i]] = sharp ? 1 : -1;
      staffTops.forEach((top, staffIndex) => {
        const rel = slots[i] - (staffIndex && !lowerIsTreble ? 2 : 0);
        (sharp ? drawSharp : drawFlat)(ink, 111 + i * 11, top + 44 - rel * STAFF_STEP);
      });
    }

    let x = 104 + count * 11;

    // Time signature opens the first system only
    if (isFirstSystem) {
      staffTops.forEach((top) => {
        svgEl('text', { x: x + 18, y: top + 21, class: 'ink-time' }, ink).textContent = piece.time[0];
        svgEl('text', { x: x + 18, y: top + 43, class: 'ink-time' }, ink).textContent = piece.time[1];
      });
      x += 40;
    } else {
      x += 10;
    }

    // Space notes by rhythm: longer values get more room, every voice shares one grid
    const VOICES = ['t', 't2', 'b', 'b2'];
    const laid = measures.map((m) => {
      const voices = {};
      VOICES.forEach((name) => { voices[name] = parseVoice(m[name]); });
      const units = Math.max(...VOICES.map((name) => voices[name].units));
      const all = VOICES.reduce((list, name) => list.concat(voices[name].events), []);
      const onsets = Array.from(new Set(all.filter((e) => !e.clef && !e.grace).map((e) => e.pos))).sort((p, q) => p - q);
      const offsetAt = new Map();
      let weight = 0;
      onsets.forEach((onset, i) => {
        offsetAt.set(onset, weight);
        const next = i + 1 < onsets.length ? onsets[i + 1] : units;
        weight += Math.pow(next - onset, 0.55);
      });
      // Grace notes and clef changes need a little elbow room before their note
      const extra = all.some((e) => e.grace) ? 1.2 : 0;
      return { m, voices, offsetAt, weight: weight + extra, lead: extra };
    });

    const PAD_LEFT = 18;
    const PAD_RIGHT = 8;
    const totalWeight = laid.reduce((sum, l) => sum + l.weight, 0) || 1;
    const scale = (cfg.xEnd - x - (PAD_LEFT + PAD_RIGHT) * laid.length) / totalWeight;
    const keynoteVoice = piece.keynote === 'b' ? 'b' : 't';

    const staves = [
      { top: cfg.treble, bottomStep: TREBLE_BOTTOM_STEP, names: ['t', 't2'], voices: {} },
      { top: cfg.bass, bottomStep: lowerIsTreble ? TREBLE_BOTTOM_STEP : BASS_BOTTOM_STEP, names: ['b', 'b2'], voices: {} }
    ];
    // Ties left open by the system above arrive here from the left margin
    staves.forEach((staff) => staff.names.forEach((name) => {
      if (carry[name]) staff.voices[name] = { tie: { x: null, steps: carry[name] } };
    }));

    laid.forEach((l, i) => {
      const width = PAD_LEFT + PAD_RIGHT + l.weight * scale;
      const left = x;
      const xOf = (pos) => {
        const at = l.offsetAt.has(pos) ? l.offsetAt.get(pos) : l.weight - l.lead;
        return left + PAD_LEFT + (l.lead + at) * scale;
      };
      const isOpeningBar = isFirstSystem && i === 0;
      // Bars are numbered through the whole piece so playback can find each notehead
      const barIndex = carry.barCount || 0;
      carry.barCount = barIndex + 1;

      staves.forEach((staff) => {
        const [upper, lower] = staff.names;
        const hasLower = l.voices[lower].events.length > 0;
        if (!l.voices[upper].events.length && !hasLower) {
          // An empty bar takes a whole-bar rest; a pickup bar is left open
          if (!l.m.pickup) drawRest(ink, left + width / 2 + 4, staff.top, 1);
          return;
        }
        const accState = {};
        const claim = new Map();
        engraveVoice(ink, keyG, l.voices[upper], staff, upper, xOf, keyAlter, {
          accState, claim, barIndex,
          forceUp: hasLower ? true : null,
          lightFirstNote: false, // nothing is lit until the piece plays; see glowNote
          lightLowHead: piece.keynoteHead === 'low'
        });
        if (hasLower) {
          engraveVoice(ink, keyG, l.voices[lower], staff, lower, xOf, keyAlter, {
            accState, occupied: claim, barIndex, forceUp: false, lightFirstNote: false
          });
        }
      });

      x += width;
      if (i < laid.length - 1) inkLine(ink, x, cfg.treble, x, cfg.bass + 44);
    });

    // Ties still open run off the right-hand end and are picked up by the next system
    staves.forEach((staff) => staff.names.forEach((name) => {
      const open = staff.voices[name] && staff.voices[name].tie;
      carry[name] = null;
      if (!open || open.x == null) return;
      open.ev.heads.filter((head) => open.steps.includes(head.step)).forEach((head) => {
        const below = open.ev.heads.length > 1 ? head === open.ev.lo : open.ev.stemUp === true;
        drawTie(ink, open.x + 9, open.x + 34, head.y, below);
      });
      carry[name] = open.steps;
    }));
  }

  function engravePiece(sectionId) {
    const sec = SECTION_META[sectionId];
    const piece = sec && PIECES[sec.piece];
    if (!piece) return;
    if (staffMarkEl) staffMarkEl.textContent = piece.mark;
    if (staffTitleEl) staffTitleEl.textContent = piece.title;
    scoreMarks.clear();
    const carry = {};
    SHEET_SYSTEMS.forEach((cfg, i) => engraveSystem(cfg, piece, piece.systems[i], i === 0, carry));
  }

  buildStaffScaffold();

  /* ------------------------------------------------------------------------
     7. DOM & Interactive Controller
     ------------------------------------------------------------------------ */
  const piano = new PianoEngine();
  const stringsViz = new StringsVisualizer(document.getElementById('strings-canvas'));

  const rootHtml = document.documentElement;
  const diveBody = document.getElementById('dive-body');
  const diveCard = document.getElementById('dive-card');
  const diveNotePill = document.getElementById('dive-note-pill');
  const diveNoteBurst = document.getElementById('dive-note-burst');
  const fallboardStatus = document.getElementById('fallboard-status');

  const btnSustain = document.getElementById('btn-sustain');
  const btnTheme = document.getElementById('btn-theme');
  const themeLabel = document.getElementById('theme-label');
  const btnMute = document.getElementById('btn-mute');
  const muteLabel = document.getElementById('mute-label');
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

  const HOME_TITLE = document.title;
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  let freePlayLocked = false;
  let activeSongKey = null;
  let songUiTimers = [];
  let returnFocusEl = null;

  // Saved preferences (private browsing or blocked storage just falls back to defaults)
  const prefs = {
    get(key) {
      try {
        return window.localStorage.getItem(`grand-octave:${key}`);
      } catch (_) {
        return null;
      }
    },
    set(key, value) {
      try {
        window.localStorage.setItem(`grand-octave:${key}`, value);
      } catch (_) {
        // Nothing to do: the setting still applies for this visit
      }
    }
  };

  // Swap the icon inside a button (icons live in the sprite at the top of index.html)
  function setButtonIcon(button, name) {
    const use = button && button.querySelector('use');
    if (use) use.setAttribute('href', `#ph-${name}`);
  }

  function applyTheme(theme, save) {
    const isIvory = theme === 'ivory';
    rootHtml.setAttribute('data-theme', isIvory ? 'ivory' : 'night');
    if (btnTheme) {
      btnTheme.setAttribute('aria-pressed', String(isIvory));
      btnTheme.setAttribute('aria-label', isIvory ? 'Theme: Ivory. Switch to Night' : 'Theme: Night. Switch to Ivory');
    }
    if (themeLabel) themeLabel.textContent = isIvory ? 'Ivory' : 'Night';
    setButtonIcon(btnTheme, isIvory ? 'sun' : 'moon');
    if (save) prefs.set('theme', isIvory ? 'ivory' : 'night');
  }

  function setMuted(muted, save) {
    piano.muted = muted;
    if (muted && activeSongKey) stopSong();
    if (btnMute) btnMute.setAttribute('aria-pressed', String(!muted));
    if (muteLabel) muteLabel.textContent = muted ? 'Muted' : 'Sound On';
    setButtonIcon(btnMute, muted ? 'speaker-slash' : 'speaker-high');
    if (save) prefs.set('muted', muted ? '1' : '0');
  }

  // The Doc clip plays on its own screen over the page, so the music stand never changes size
  const clipStage = document.getElementById('clip-stage');
  const clipScreen = document.getElementById('clip-screen');
  const clipClose = document.getElementById('clip-close');
  let clipOpener = null;
  let resumeAfterClip = false;
  const pageBehindClip = Array.from(document.querySelectorAll('body > header, body > main'));

  const clipIsOpen = () => Boolean(clipStage && !clipStage.hidden);

  // resume = true when the visitor closed the clip themselves: the section's piece, paused
  // for the clip, then carries on from where it stopped
  function stopDocClip(resume = false) {
    const pickUpPiece = resume === true && resumeAfterClip;
    resumeAfterClip = false;
    if (!clipIsOpen()) return;
    clipScreen.textContent = ''; // removing the player is what stops the sound
    clipStage.hidden = true;
    pageBehindClip.forEach((el) => { el.inert = false; });
    if (clipOpener && clipOpener.isConnected) clipOpener.focus({ preventScroll: true });
    clipOpener = null;
    if (pickUpPiece && player && player.key === 'score' && player.paused) {
      resumePlayer();
      setScoreButton('playing');
    }
  }

  // Opening the clip adds a history entry, so the browser's Back (or a phone's back swipe)
  // closes the clip first. Closing it any other way steps back over that entry.
  const closeDocClip = () => {
    if (clipIsOpen() && window.history.state && window.history.state.clip) {
      window.history.back(); // popstate does the closing
    } else {
      stopDocClip(true);
    }
  };

  function openDocClip(videoId, opener) {
    if (!clipStage || !clipScreen) return;
    // The clip has its own sound. A section's piece keeps its place and waits; anything else stops.
    if (player && player.key === 'score') {
      resumeAfterClip = !player.paused; // only pick it up again if it was actually playing
      if (!player.paused) {
        pausePlayer();
        setScoreButton('paused');
      }
    } else if (activeSongKey) {
      stopSong();
    }
    clipScreen.innerHTML = `
      <iframe
        src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0"
        title="Tony Chen as pianist in Doc Season 3"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowfullscreen
      ></iframe>
    `;
    clipOpener = opener;
    clipStage.hidden = false;
    try {
      const fromPiano = Boolean(window.history.state && window.history.state.fromPiano);
      window.history.pushState({ clip: true, fromPiano }, '', window.location.href);
    } catch (_) {
      // No history available: the close button and Esc still work
    }
    pageBehindClip.forEach((el) => { el.inert = true; }); // keep Tab inside the overlay
    if (clipClose) clipClose.focus({ preventScroll: true });
  }

  if (clipStage) {
    if (clipClose) clipClose.addEventListener('click', closeDocClip);
    // A click on the dimmed surround closes it too
    clipStage.addEventListener('click', (e) => {
      if (e.target === clipStage) closeDocClip();
    });
  }

  if (diveBody) {
    diveBody.querySelectorAll('[data-play-doc]').forEach((watchBtn) => {
      watchBtn.addEventListener('click', () => openDocClip(watchBtn.dataset.playDoc || 'UmP8oyt6SbY', watchBtn));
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

  const isDived = () => rootHtml.classList.contains('is-dived');

  /* ------------------------------------------------------------------------
     8. Sections, Deep Links & Browser History
        Each section lives at its own address (#stage, #encore...). Opening one
        from the piano adds a history entry, so Back returns to the piano;
        hopping between sections replaces it, so Back never walks the tabs.
     ------------------------------------------------------------------------ */
  function sectionFromLocation() {
    let id = '';
    try {
      id = decodeURIComponent(window.location.hash.replace(/^#/, '')).toLowerCase();
    } catch (_) {
      id = '';
    }
    return Object.prototype.hasOwnProperty.call(SECTION_META, id) ? id : null;
  }

  // Turning the page on the stand. The new page is already in place underneath; a copy of
  // the page being left is peeled off it by a fold of paper that travels slowly across,
  // the way a sheet bends over when it is turned. Nothing else on the stand moves.
  // forward = towards a later section (the page turns over to the left).
  let pendingLeafFit = null;
  function turnPageAway(forward) {
    if (!diveCard || !diveCard.parentElement) return;
    diveCard.parentElement.querySelectorAll('.page-leaf').forEach((old) => old.remove());

    const sheet = diveCard.cloneNode(true);
    sheet.removeAttribute('id');
    sheet.removeAttribute('tabindex');
    sheet.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    sheet.classList.add('page-leaf-sheet');

    const fold = document.createElement('span');
    fold.className = 'page-leaf-fold';

    const leaf = document.createElement('div');
    leaf.className = `page-leaf ${forward ? 'turns-forward' : 'turns-back'}`;
    leaf.setAttribute('aria-hidden', 'true');
    leaf.inert = true;
    const from = { left: diveCard.offsetLeft, top: diveCard.offsetTop, right: diveCard.offsetLeft + diveCard.offsetWidth, bottom: diveCard.offsetTop + diveCard.offsetHeight };
    const place = (box) => {
      leaf.style.left = `${box.left}px`;
      leaf.style.top = `${box.top}px`;
      leaf.style.width = `${box.right - box.left}px`;
      leaf.style.height = `${box.bottom - box.top}px`;
    };
    place(from);
    leaf.append(sheet, fold);
    diveCard.parentElement.appendChild(leaf);

    // Pages differ in size (Coda is the tallest). Once the new page is in, the leaf grows to
    // cover whichever of the two is bigger, so the fold always runs the full page.
    pendingLeafFit = () => {
      if (!leaf.isConnected) return;
      place({
        left: Math.min(from.left, diveCard.offsetLeft),
        top: Math.min(from.top, diveCard.offsetTop),
        right: Math.max(from.right, diveCard.offsetLeft + diveCard.offsetWidth),
        bottom: Math.max(from.bottom, diveCard.offsetTop + diveCard.offsetHeight)
      });
    };

    const done = () => leaf.remove();
    fold.addEventListener('animationend', done);
    setTimeout(done, 1800); // in case the animation never runs (a hidden tab, say)
  }

  // Visit counts: the counting script (loaded at the end of index.html) records one visit per
  // page load by itself. Opening a section is recorded as an event beside that, so the
  // dashboard shows which sections people look at. If the script is blocked or still loading,
  // nothing happens: the site never depends on it.
  // Adding ?stats to the address shows the counts in a corner of the page (see the end of
  // this file). Those look-ins are not counted as visits themselves.
  const STATS_SITE = 'https://tonychen.goatcounter.com';
  const statsMode = new URLSearchParams(window.location.search).has('stats');
  // Every visit is filed under one page, "/", whatever extras a shared link adds to the
  // address (tracking tags and the like). The site has a single page, so that count is the visits.
  window.goatcounter = statsMode ? { no_onload: true } : { path: '/' };

  function countSectionVisit(sectionId) {
    if (statsMode) return;
    const meta = SECTION_META[sectionId];
    const send = () => {
      const gc = window.goatcounter;
      if (!gc || typeof gc.count !== 'function') return false;
      gc.count({ path: `section-${sectionId}`, title: meta ? meta.title : sectionId, event: true });
      return true;
    };
    if (!send()) setTimeout(send, 2500); // a deep link can open a section before the script arrives
  }

  function showSection(sectionId, opts = {}) {
    const sec = SECTION_META[sectionId];
    if (!sec || !diveBody) return;
    const wasDived = isDived();

    stopDocClip();
    if (activeSongKey === 'score') stopSong(); // playing or paused

    // Between two sections, and with motion allowed, the outgoing page turns away
    const order = Object.keys(SECTION_META);
    if (wasDived && currentSectionId && currentSectionId !== sectionId && opts.burst !== false
        && !(reducedMotion && reducedMotion.matches)) {
      turnPageAway(order.indexOf(sectionId) > order.indexOf(currentSectionId));
    }
    if (currentSectionId === 'coda' && sectionId !== 'coda') clearRequestStatus();
    if (currentSectionId !== sectionId) countSectionVisit(sectionId);
    currentSectionId = sectionId;
    if (opts.burst !== false && !(reducedMotion && reducedMotion.matches)) {
      triggerDiveNoteBurst(opts.originEl || null);
    }
    engravePiece(sectionId);

    diveBody.querySelectorAll('.note-panel').forEach((panel) => {
      panel.hidden = panel.dataset.panel !== sectionId;
    });
    if (pendingLeafFit) {
      pendingLeafFit();
      requestAnimationFrame(pendingLeafFit); // again once the new page has been laid out and filled
      setTimeout(pendingLeafFit, 120);
    }

    if (diveNotePill) {
      diveNotePill.textContent = `${sec.note} · ${sec.title}`;
    }

    document.querySelectorAll('.note-tab').forEach((tab) => {
      const active = tab.dataset.openSection === sectionId;
      tab.classList.toggle('is-active', active);
      if (active) {
        tab.setAttribute('aria-current', 'true');
      } else {
        tab.removeAttribute('aria-current');
      }
    });

    rootHtml.classList.add('is-dived');
    document.title = `${sec.title} · Tony Chen`;

    // The tooltip names the piece the button plays
    if (scorePlayBtn) scorePlayBtn.title = `${PIECES[sec.piece].title} (Space to play or pause)`;

    // Arriving from the piano: hand focus to the sheet so keyboard and screen-reader users land in it
    if (!wasDived && opts.focus !== false && diveCard) {
      diveCard.focus({ preventScroll: true });
    }
  }

  // The thank-you or error under the request form belongs to that visit to Coda: it is gone
  // when the page is left, so coming back later shows a clean form
  function clearRequestStatus() {
    const status = document.getElementById('request-status');
    if (!status) return;
    status.textContent = '';
    status.classList.remove('is-problem');
  }

  function showPiano() {
    if (!isDived()) return;
    stopDocClip();
    if (activeSongKey === 'score') stopSong();
    if (currentSectionId === 'coda') clearRequestStatus();
    rootHtml.classList.remove('is-dived');
    document.title = HOME_TITLE;
    setTimeout(() => stringsViz.resize(), 80);

    if (returnFocusEl) {
      returnFocusEl.focus({ preventScroll: true });
    } else if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    returnFocusEl = null;
  }

  function openSection(sectionId, originEl = null) {
    if (!SECTION_META[sectionId]) return;
    const url = `#${sectionId}`;
    try {
      if (isDived()) {
        window.history.replaceState(window.history.state, '', url);
      } else {
        window.history.pushState({ fromPiano: true }, '', url);
      }
    } catch (_) {
      // History can be unavailable (some embedded previews); the section still opens
    }
    showSection(sectionId, { originEl });
    autoplayScoreSoon();
  }

  function closeSection() {
    if (!isDived()) return;
    const state = window.history.state;
    if (state && state.fromPiano) {
      // Normally one step back reaches the piano. After Forward onto a closed clip's entry
      // the section's own entry sits in between, so step over that as well.
      window.history.go(state.clip ? -2 : -1); // popstate brings the piano back
      return;
    }
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (_) {
      // See openSection
    }
    showPiano();
  }

  window.addEventListener('popstate', () => {
    const sectionId = sectionFromLocation();
    // Back out of the Doc clip (or Forward onto its spent entry): the section itself has not
    // changed, so close the clip if it is open and leave the page and its piece alone
    if (sectionId && sectionId === currentSectionId && isDived()) {
      stopDocClip(true);
      return;
    }
    if (sectionId) {
      showSection(sectionId, { burst: false });
    } else {
      showPiano();
    }
  });

  function updateFallboardNote(normNote) {
    const clean = CLEAN_NOTE_LABEL[normNote];
    const freq = PITCHES[normNote];
    if (!clean || !freq || !fallboardStatus || activeSongKey || lesson) return;
    const modeText = piano.muted ? 'MUTED' : 'CONCERT GRAND';
    fallboardStatus.textContent = `NOTE ${clean} · ${freq.toFixed(1)} HZ · ${modeText}`;
  }

  // A key the site is playing for you: pressed down and lit red, so it can be followed by eye
  function animatePlayedKey(normNote, holdMs = 220) {
    const btn = keyByNote.get(normNote);
    if (!btn) return;
    btn.classList.add('is-pressed', 'is-played');
    setTimeout(() => btn.classList.remove('is-pressed', 'is-played'), holdMs);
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
     9. Playback: one player for the favourite pieces and the section scores
        Notes are handed to the sound engine a moment before they are due,
        not all at once. That is what lets a piece be paused and resumed, and
        lets the Sustain switch change the notes that are still to come.
     ------------------------------------------------------------------------ */
  const scorePlayBtn = document.getElementById('score-play');
  let currentSectionId = null;
  let player = null;       // the piece in progress, playing or paused
  let glowTimers = [];

  const LOOKAHEAD_SEC = 0.25;
  const icon = (name) => `<svg class="ph" aria-hidden="true"><use href="#ph-${name}"/></svg>`;

  // What is being heard right now lags the audio clock by the output delay
  const outputLag = () => Math.min(0.3, (piano.ctx && (piano.ctx.outputLatency || piano.ctx.baseLatency)) || 0);

  // The section's play button: 'playing' shows Pause; 'paused' and 'idle' show Play
  function setScoreButton(state) {
    if (!scorePlayBtn) return;
    const playing = state === 'playing';
    scorePlayBtn.classList.toggle('is-playing', playing);
    scorePlayBtn.setAttribute('aria-pressed', String(playing));
    // While a piece is playing or paused, the only lit note is the one being played
    rootHtml.classList.toggle('is-score-active', state !== 'idle');
    const label = scorePlayBtn.querySelector('span');
    if (label) label.innerHTML = playing ? `${icon('pause')} Pause` : `${icon('play')} ${state === 'paused' ? 'Resume' : 'Play the score'}`;
  }

  function clearNoteGlows() {
    glowTimers.forEach((id) => clearTimeout(id));
    glowTimers = [];
    document.querySelectorAll('.note-glow').forEach((el) => el.remove());
  }

  // Light the notehead(s) of the note now sounding, on the engraved sheet.
  // held = true keeps it lit with no fade, for the note a paused piece stopped on.
  function glowNote(step, held = false) {
    const marks = scoreMarks.get(step.markId);
    if (!marks) return;
    const ms = Math.max(220, Math.min(2600, step.holdSec * 1000));
    marks.forEach((m) => {
      if (!m.g.isConnected) return;
      const glow = svgEl('g', held
        ? { class: 'note-glow is-held' }
        : { class: 'note-glow', style: `animation-duration:${ms}ms` }, m.g);
      svgEl('circle', { cx: m.x, cy: m.y, r: 15, class: 'note-glow-halo' }, glow);
      svgEl('ellipse', { cx: m.x, cy: m.y, rx: 7.2, ry: 5.2, transform: `rotate(-18 ${m.x} ${m.y})` }, glow);
      if (!held) glowTimers.push(setTimeout(() => glow.remove(), ms));
    });
  }

  // Leave the note (or chord, or both hands) the piece was paused on glowing
  function holdGlowsAt(p) {
    const at = p.offset - outputLag();
    const begun = (p.lit || []).filter((l) => l.at <= at);
    if (!begun.length) return;
    const sounding = begun.filter((l) => at < l.until);
    const latest = begun[begun.length - 1].at;
    (sounding.length ? sounding : begun.filter((l) => l.at === latest)).forEach((l) => glowNote(l.step, true));
  }

  function resetPlaybackUi() {
    document.querySelectorAll('.song-btn').forEach((b) => b.classList.remove('is-playing'));
    setScoreButton('idle');
    clearNoteGlows();
    if (fallboardStatus) {
      fallboardStatus.textContent = 'CONCERT GRAND';
    }
  }

  // Stop whatever is playing (or paused) and silence it
  function stopSong() {
    songUiTimers.forEach((id) => clearTimeout(id));
    songUiTimers = [];
    if (player) clearInterval(player.timer);
    player = null;
    piano.cancelScheduledSongVoices();
    activeSongKey = null;
    resetPlaybackUi();
  }

  // The excerpt fades away over its last seconds; worked out again after a pause
  const FAV_FADE_TAIL_SEC = 1.4; // how long the last melody note of a favourite piece is heard

  function scheduleFade(p) {
    if (!p.fadeSec || !p.session || !piano.ctx) return;
    const now = piano.ctx.currentTime;
    const elapsed = now - p.t0;
    const fadeStart = p.endSec - p.fadeSec;
    [p.session.dryBus, p.session.wetBus].forEach((bus) => {
      if (elapsed < fadeStart) {
        bus.gain.setValueAtTime(1, p.t0 + fadeStart);
      } else {
        bus.gain.setValueAtTime(Math.max(0.0001, 1 - (elapsed - fadeStart) / p.fadeSec), now);
      }
      bus.gain.linearRampToValueAtTime(0.0001, Math.max(now + 0.05, p.t0 + p.endSec));
    });
  }

  function pumpPlayer() {
    const p = player;
    const ctx = piano.ctx;
    if (!p || p.paused || !ctx) return;
    const elapsed = ctx.currentTime - p.t0;

    // Hand over the notes due in the next quarter second. A hidden tab's timers are slowed
    // right down by the browser, so there everything left is handed over at once.
    const horizon = document.hidden ? Infinity : elapsed + LOOKAHEAD_SEC;
    while (p.nextStep < p.steps.length && p.steps[p.nextStep].sec <= horizon) {
      const s = p.steps[p.nextStep++];
      piano.playNote(s.freq, s.vel, Math.max(0, s.sec - elapsed), p.session, s.opts);
    }

    // Visuals follow the audio clock, so they stay in step even on a page's first sound
    const heard = elapsed - outputLag();
    while (p.nextCue < p.cues.length && p.cues[p.nextCue].at <= heard) p.cues[p.nextCue++].run();

    if (heard >= p.endSec) {
      clearInterval(p.timer);
      player = null;
      activeSongKey = null;
      piano.activeSongSession = null;
      resetPlaybackUi();
      if (p.key === 'score') loopScoreSoon();
    }
  }

  // A section's piece comes round again after a breath of silence, for as long as the
  // section stays open. Pausing, leaving, muting or watching the clip all break the loop,
  // and a tab that is not being looked at does not go on playing to nobody.
  const SCORE_LOOP_REST_MS = 2000;

  function loopScoreSoon() {
    const sectionId = currentSectionId;
    songUiTimers.push(setTimeout(() => {
      if (!isDived() || currentSectionId !== sectionId || player) return;
      if (piano.muted || clipIsOpen() || document.hidden) return;
      playScore(true);
    }, SCORE_LOOP_REST_MS));
  }

  // steps: [{ sec, freq, vel, opts }]; cues: [{ at, run }]; both in seconds from the start
  function startPlayer(key, steps, cues, { endSec, fadeSec = 0, lit = [] }) {
    stopSong();
    const session = piano.startSongSession();
    if (!session) return false;
    activeSongKey = key;
    player = {
      key, endSec, fadeSec, session,
      lit: lit.slice().sort((a, b) => a.at - b.at), // which noteheads are lit when, for pausing
      steps: steps.slice().sort((a, b) => a.sec - b.sec),
      cues: cues.slice().sort((a, b) => a.at - b.at),
      t0: piano.ctx.currentTime,
      nextStep: 0,
      nextCue: 0,
      paused: false,
      offset: 0
    };
    scheduleFade(player);
    player.timer = setInterval(pumpPlayer, 30);
    pumpPlayer();
    return true;
  }

  function pausePlayer() {
    const p = player;
    if (!p || p.paused || !piano.ctx) return;
    p.offset = piano.ctx.currentTime - p.t0;
    p.paused = true;
    clearInterval(p.timer);
    piano.cancelScheduledSongVoices(0.2); // a quick fade, not a hard cut
    clearNoteGlows();
    holdGlowsAt(p);
    // Notes already handed over but not yet begun were silenced with the rest: queue them again
    while (p.nextStep > 0 && p.steps[p.nextStep - 1].sec >= p.offset) p.nextStep--;
  }

  function resumePlayer() {
    const p = player;
    if (!p || !p.paused) return;
    p.session = piano.startSongSession();
    if (!p.session) return;
    p.t0 = piano.ctx.currentTime - p.offset;
    p.paused = false;
    clearNoteGlows();
    scheduleFade(p);
    p.timer = setInterval(pumpPlayer, 30);
    pumpPlayer();
  }

  /* ----- The three favourite pieces (piano page) ----- */
  function toggleSong(songKey) {
    if (activeSongKey === songKey) {
      stopSong();
      return;
    }
    const song = SONGS[songKey];
    if (!song) return;
    if (lesson) endLesson();

    // Asking for a song is asking to hear it: turn the sound back on rather than play silently
    if (piano.muted) setMuted(false, true);

    const leadInSec = 0.05;
    let maxEndSec = 0;
    let lastMelodySec = 0;
    const steps = [];
    const cues = [];
    const tone = song.tone || {}; // how bright the melody is, so the three pieces sound like one piano

    song.steps.forEach((step) => {
      const freq = PITCHES[step.note];
      if (!freq) return;
      const sec = leadInSec + step.sec;
      maxEndSec = Math.max(maxEndSec, sec + step.holdSec);
      lastMelodySec = Math.max(lastMelodySec, sec);
      steps.push({
        sec, freq, vel: step.vel,
        opts: step.legato
          ? Object.assign({ legato: true, holdSec: step.holdSec, attackSec: step.attackSec, releaseSec: step.releaseSec }, tone)
          : (song.tone ? tone : null)
      });

      // Key press & string shimmer, cued to the same moment as the sound
      const norm = VISIBLE_KEY_NORMALIZE[step.note];
      cues.push({
        at: sec,
        run: () => {
          if (norm) {
            animatePlayedKey(norm, Math.max(150, step.holdSec * 850));
            stringsViz.strike(STRING_INDEX[norm] || 0, step.vel);
          } else {
            stringsViz.strike(12, step.vel * 0.72);
          }
        }
      });
    });

    // The left hand rides along softly, with no keys to light
    (song.left || []).forEach((step) => {
      const freq = noteFreq(step.note);
      if (!freq) return;
      const sec = leadInSec + step.sec;
      maxEndSec = Math.max(maxEndSec, sec + step.holdSec);
      steps.push({ sec, freq, vel: step.vel, opts: Object.assign({ legato: true, holdSec: step.holdSec, attackSec: 0.03, releaseSec: 1.3 }, song.leftTouch) });
    });

    // Fade out over the last seconds (a little shorter than the section pieces). These
    // pieces end on one long held note; a fade timed to the end of its ring would fall almost
    // entirely on a note that is dying away anyway and go unheard. So the fade is timed to
    // finish shortly after the last melody note is struck, and the closing notes get quieter.
    const endSec = Math.min(maxEndSec + 0.6, lastMelodySec + FAV_FADE_TAIL_SEC);
    const fadeSec = Math.min(2.7, Math.max(1.8, endSec * 0.25));
    if (!startPlayer(songKey, steps, cues, { endSec, fadeSec })) return;

    const btn = document.querySelector(`.song-btn[data-song="${songKey}"]`);
    if (btn) btn.classList.add('is-playing');
    if (fallboardStatus) {
      fallboardStatus.textContent = `PLAYING · ${song.title.toUpperCase()}`;
    }
  }

  /* ----- A section's engraved opening ----- */
  // Turn the same text the engraver draws into timed notes. markId ties each note to its
  // notehead on the sheet (see scoreMarks) so it can glow as it sounds.
  function scoreSteps(piece) {
    const baseUnit = 60 / (piece.bpm || 100) / 4; // one sixteenth, in seconds
    // A piece may shape itself bar by bar: rubato stretches (>1) or presses on (<1) the time,
    // dynamics swell and fade the loudness, and inner notes of a chord sit under the top one
    const expr = piece.expression || {};
    const rubato = expr.rubato || [];
    const dynamics = expr.dynamics || [];
    const voiceVel = Object.assign({ t: 0.5, t2: 0.36, b: 0.36, b2: 0.36 }, expr.voices);
    const innerVel = expr.inner == null ? 1 : expr.inner;
    const steps = [];
    const openTies = {};
    let barStart = 0; // in seconds
    let barIndex = -1;
    let barsLeft = piece.playBars || Infinity; // some excerpts stop at a phrase end before the last engraved bar

    piece.systems.forEach((system) => {
      const bars = Array.isArray(system) ? system : (system && system.bars) || [];
      bars.forEach((bar) => {
        barIndex++;
        if (barsLeft-- <= 0) return;
        const unit = baseUnit * (rubato[barIndex] == null ? 1 : rubato[barIndex]);
        let barUnits = 0;
        ['t', 't2', 'b', 'b2'].forEach((name) => {
          const voice = parseVoice(bar[name]);
          barUnits = Math.max(barUnits, voice.units);
          const vel = voiceVel[name] * (dynamics[barIndex] == null ? 1 : dynamics[barIndex]);
          let graces = [];

          voice.events.forEach((ev, evIndex) => {
            if (!ev.heads) return;
            if (ev.grace) {
              graces.push(ev);
              return;
            }
            const sec = barStart + ev.pos * unit;
            const holdSec = ev.units * unit;
            const markId = `${barIndex}:${name}:${evIndex}`;

            graces.forEach((grace, i) => grace.heads.forEach((h) => {
              steps.push({ freq: pitchFreq(h.letter, h.alter, h.octave), sec: sec - 0.075 * (graces.length - i), vel: vel * 0.8, holdSec: 0.12 });
            }));
            graces = [];

            // A note tied from the one before is not struck again: it just lengthens that note
            const arriving = openTies[name] || {};
            const leaving = {};
            let struck = false;
            const topStep = ev.heads[ev.heads.length - 1].step;
            ev.heads.forEach((h) => {
              let step = arriving[h.step];
              if (step) {
                step.holdSec += holdSec;
              } else {
                // The top note of a chord carries the line; the notes under it are played more softly
                const headVel = h.step === topStep ? vel : vel * innerVel;
                step = { freq: pitchFreq(h.letter, h.alter, h.octave), sec, vel: headVel, holdSec, markId: struck ? null : markId };
                struck = true; // one glow per chord is enough: it lights every head of the chord
                steps.push(step);
              }
              if (h.tied) leaving[h.step] = step;
            });
            openTies[name] = ev.tied ? leaving : null;
          });
        });
        barStart += barUnits * unit;
      });
    });
    return steps;
  }

  // auto = started by opening a section, not by pressing the button
  function playScore(auto = false) {
    const sec = SECTION_META[currentSectionId];
    const piece = sec && PIECES[sec.piece];
    if (!piece) return;
    if (auto && (piano.muted || clipIsOpen())) return; // never override the mute switch uninvited
    stopDocClip();
    if (piano.muted) setMuted(false, true);

    const leadInSec = 0.25;
    let maxEndSec = 0;
    const steps = [];
    const cues = [];
    const lit = [];
    // How the notes are struck and released; a piece can ask for a smoother touch
    const touch = Object.assign({ attackSec: 0.025, overlap: 1, releaseSec: 1.0, brightness: 1 }, piece.touch);

    scoreSteps(piece).forEach((step) => {
      const at = leadInSec + step.sec;
      maxEndSec = Math.max(maxEndSec, at + step.holdSec);
      steps.push({
        sec: at, freq: step.freq, vel: step.vel,
        opts: { legato: true, holdSec: step.holdSec * touch.overlap, attackSec: touch.attackSec, releaseSec: touch.releaseSec, brightness: touch.brightness }
      });
      if (step.markId) {
        cues.push({ at, run: () => glowNote(step) });
        lit.push({ at, until: at + step.holdSec, step });
      }
    });

    const fadeSec = Math.min(3.5, Math.max(1.8, maxEndSec * 0.25));
    if (startPlayer('score', steps, cues, { endSec: maxEndSec + 0.5, fadeSec, lit })) setScoreButton('playing');
  }

  // Every section plays its piece when it is opened. Pause affects only the piece on the
  // stand; the Sound switch is the way to keep the whole site quiet, and it is remembered.
  const willAutoplay = () => !piano.muted;

  function autoplayScoreSoon() {
    if (!willAutoplay()) return;
    // Start as the section settles into place. The piece opens on the section's own note,
    // so that first note stands in for the key that was pressed (which stays silent).
    songUiTimers.push(setTimeout(() => {
      if (isDived() && !player) playScore(true);
    }, 320));
  }

  function toggleScore() {
    if (player && player.key === 'score') {
      if (player.paused) {
        resumePlayer();
        setScoreButton('playing');
      } else {
        pausePlayer();
        setScoreButton('paused');
      }
      return;
    }
    playScore(false);
  }

  if (scorePlayBtn) {
    scorePlayBtn.addEventListener('click', toggleScore);
  }

  /* ------------------------------------------------------------------------
     Learn a tune (Play mode): follow the glowing key through Ode to Joy
     Beethoven's theme in its original key, D major. The next key glows and waits;
     there is no timer and no wrong answer. At the end the tune is played back in time.
     ------------------------------------------------------------------------ */
  // [key, length in quarter-note beats]
  const ODE_TO_JOY = [
    ['F#4', 1], ['F#4', 1], ['G4', 1], ['A4', 1],
    ['A4', 1], ['G4', 1], ['F#4', 1], ['E4', 1],
    ['D4', 1], ['D4', 1], ['E4', 1], ['F#4', 1],
    ['F#4', 1.5], ['E4', 0.5], ['E4', 2],
    ['F#4', 1], ['F#4', 1], ['G4', 1], ['A4', 1],
    ['A4', 1], ['G4', 1], ['F#4', 1], ['E4', 1],
    ['D4', 1], ['D4', 1], ['E4', 1], ['F#4', 1],
    ['E4', 1.5], ['D4', 0.5], ['D4', 2]
  ];
  const PLAY_HINT = 'Play freely: the keys only make music.';
  const EXPLORE_HINT = 'Press a labeled key to dive into a note.';

  const LESSON_INVITE = 'New to the piano? Press Learn a tune and follow the lights.';
  const lessonBanner = document.getElementById('lesson-banner');
  // The lesson speaks on its own line, apart from the introduction under the name
  const sayLesson = (text) => {
    if (lessonBanner) lessonBanner.textContent = text;
  };

  const btnLearn = document.getElementById('btn-learn');
  let lesson = null; // { index } while a lesson is under way

  function setLearnButton(learning) {
    if (!btnLearn) return;
    btnLearn.setAttribute('aria-pressed', String(learning));
    const label = btnLearn.querySelector('span');
    if (label) label.textContent = learning ? 'Stop lesson' : 'Learn a tune';
  }

  function showNextLessonKey() {
    allKeyBtns.forEach((b) => b.classList.remove('is-next'));
    if (!lesson) return;
    const btn = keyByNote.get(ODE_TO_JOY[lesson.index][0]);
    if (btn) {
      void btn.offsetWidth; // restart the pulse when the same key comes up twice in a row
      btn.classList.add('is-next');
    }
    if (fallboardStatus) {
      fallboardStatus.textContent = `ODE TO JOY · NOTE ${lesson.index + 1} OF ${ODE_TO_JOY.length}`;
    }
  }

  function endLesson(message) {
    lesson = null;
    allKeyBtns.forEach((b) => b.classList.remove('is-next'));
    rootHtml.classList.remove('is-learning');
    setLearnButton(false);
    if (fallboardStatus && !activeSongKey) fallboardStatus.textContent = 'CONCERT GRAND';
    sayLesson(message || LESSON_INVITE);
  }

  function startLesson() {
    stopSong();
    setMode('play');
    lesson = { index: 0 };
    rootHtml.classList.add('is-learning');
    setLearnButton(true);
    sayLesson('Press the glowing key. Take your time.');
    showNextLessonKey();
  }

  // The whole tune, in time, as the reward for finishing
  function playOdeBack() {
    const beat = 0.5; // 120 quarter notes a minute
    let at = 0.1;
    const steps = [];
    const cues = [];
    ODE_TO_JOY.forEach(([note, beats]) => {
      const sec = at;
      const holdSec = beats * beat;
      steps.push({ sec, freq: PITCHES[note], vel: 0.72, opts: { legato: true, holdSec: holdSec * 0.96, attackSec: 0.02, releaseSec: 1.1 } });
      cues.push({
        at: sec,
        run: () => {
          animatePlayedKey(note, Math.max(150, holdSec * 800));
          stringsViz.strike(STRING_INDEX[note] || 0, 0.72);
        }
      });
      at += holdSec;
    });
    if (startPlayer('ode', steps, cues, { endSec: at + 0.8 }) && fallboardStatus) {
      fallboardStatus.textContent = 'PLAYING · ODE TO JOY';
    }
  }

  // Called for every key the visitor plays, by mouse, touch or laptop keyboard
  function lessonPressed(note) {
    if (!lesson || note !== ODE_TO_JOY[lesson.index][0]) return; // any other key simply sounds
    lesson.index++;
    if (lesson.index < ODE_TO_JOY.length) {
      showNextLessonKey();
      return;
    }
    endLesson("Bravo! That was Beethoven's Ode to Joy. Here it is in time.");
    songUiTimers.push(setTimeout(playOdeBack, 900));
  }

  if (btnLearn) {
    btnLearn.addEventListener('click', () => {
      if (lesson) {
        endLesson();
      } else {
        startLesson();
      }
    });
  }

  /* ------------------------------------------------------------------------
     10. Event Listeners
     ------------------------------------------------------------------------ */
  allKeyBtns.forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (activeSongKey) stopSong();
      const opensSection = !freePlayLocked && Boolean(btn.dataset.section);
      if (opensSection && willAutoplay()) {
        // The section's piece is about to begin on this note: press the key, but let the
        // piece's first note be the sound, so the note is not heard twice
        animateVisibleKey(btn.dataset.note, 240);
        stringsViz.strike(STRING_INDEX[btn.dataset.note] || 0, 0.8);
      } else {
        strikeImmediate(btn.dataset.note, 0.80, 240);
        lessonPressed(btn.dataset.note);
      }

      // A mouse or touch press gives focus back, so Space stays the sustain pedal;
      // a keyboard press keeps it, and returns here when the section closes
      const viaPointer = e.detail > 0;
      if (viaPointer) btn.blur();

      if (!freePlayLocked && btn.dataset.section) {
        returnFocusEl = viaPointer ? null : btn;
        openSection(btn.dataset.section, btn);
      }
    });
  });

  // Moving between sections from inside one: sound the section's note, then open it
  const SECTION_ORDER = Object.keys(SECTION_META);
  const NOTE_SECTIONS = {};
  SECTION_ORDER.forEach((id) => {
    const letter = SECTION_META[id].note.toLowerCase();
    (NOTE_SECTIONS[letter] = NOTE_SECTIONS[letter] || []).push(id);
  });

  function goToSection(sectionId) {
    const tab = document.querySelector(`.note-tab[data-open-section="${sectionId}"]`);
    // With the piece about to start on this very note, sounding it here too would play it twice
    if (tab && tab.dataset.tabNote && !willAutoplay()) strikeImmediate(tab.dataset.tabNote, 0.74, 220);
    openSection(sectionId, tab);
  }

  // Which control, if any, holds focus only because it was clicked or tapped (not tabbed to)
  let pointerFocused = null;
  document.addEventListener('pointerdown', (e) => {
    pointerFocused = e.target instanceof Element ? e.target.closest('button, a') : null;
  }, { capture: true, passive: true });
  document.addEventListener('focusin', (e) => {
    if (e.target !== pointerFocused) pointerFocused = null; // focus moved some other way
  });

  // Physical laptop keyboard on the piano page (A W S E D F T G Y H U J K): pure musical playing
  const heldKeys = new Set();
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && clipIsOpen()) {
      closeDocClip();
      return;
    }
    if (e.key === 'Escape' && isDived()) {
      closeSection();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = document.activeElement ? document.activeElement.tagName : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    // Inside a section the keyboard steers instead of playing: Space plays or pauses the
    // piece, the arrows step through the sections, and a note letter jumps to its section
    if (isDived()) {
      if (e.code === 'Space') {
        const focused = document.activeElement;
        // A control reached with Tab is pressed by Space, as on any page. One that merely kept
        // focus after a mouse click or tap (a section tab, say) is not: Space means play or pause.
        if ((tag === 'BUTTON' || tag === 'A') && focused !== pointerFocused) return;
        e.preventDefault();
        if (focused && focused !== document.body && focused === pointerFocused) focused.blur();
        if (!e.repeat) toggleScore();
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const count = SECTION_ORDER.length;
        const at = SECTION_ORDER.indexOf(currentSectionId);
        goToSection(SECTION_ORDER[(at + (e.key === 'ArrowRight' ? 1 : -1) + count) % count]);
        return;
      }
      const targets = e.repeat ? null : NOTE_SECTIONS[(e.key || '').toLowerCase()];
      if (targets) {
        // C names two sections (low C and high C), so pressing it again moves to the other one
        const next = targets[(targets.indexOf(currentSectionId) + 1) % targets.length];
        if (next !== currentSectionId) goToSection(next);
      }
      return;
    }

    // A button that only kept focus from a mouse click or tap (Sustain, say) lets go of it as
    // soon as the keyboard is used to play, so Space is the pedal again and no ring lingers
    let onControl = tag === 'BUTTON' || tag === 'A';
    if (onControl && document.activeElement === pointerFocused
        && (e.code === 'Space' || keyByShortcut.has((e.key || '').toLowerCase()))) {
      document.activeElement.blur();
      pointerFocused = null;
      onControl = false;
    }

    if (e.code === 'Space' && !onControl) {
      e.preventDefault();
      piano.momentaryPedal = true;
      piano.updateMix();
      return;
    }

    const k = (e.key || '').toLowerCase();
    if (heldKeys.has(k)) return;

    const btn = keyByShortcut.get(k);
    if (!btn) return;

    heldKeys.add(k);
    if (activeSongKey) stopSong();
    strikeImmediate(btn.dataset.note, 0.78, 230);
    lessonPressed(btn.dataset.note);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      piano.momentaryPedal = false;
      piano.updateMix();
      return;
    }
    heldKeys.delete((e.key || '').toLowerCase());
  });

  // Coming back to the page: wake the sound engine before the first key is pressed
  const wakeAudio = () => piano.wake();
  window.addEventListener('focus', wakeAudio);
  window.addEventListener('pageshow', wakeAudio);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wakeAudio();
  });
  // A press reaches us a moment before the click that plays the note, which is a useful head start
  document.addEventListener('pointerdown', wakeAudio, { capture: true, passive: true });

  // Leaving the window can swallow a key-up; never leave a note or the pedal stuck
  window.addEventListener('blur', () => {
    heldKeys.clear();
    if (piano.momentaryPedal) {
      piano.momentaryPedal = false;
      piano.updateMix();
    }
  });

  // Section tabs on the music-stand ledge (also reached with the arrows and the note letters)
  document.querySelectorAll('[data-open-section]').forEach((tab) => {
    tab.addEventListener('click', () => goToSection(tab.dataset.openSection));
  });

  if (btnExitDive) {
    btnExitDive.addEventListener('click', () => closeSection());
  }

  const brandHome = document.getElementById('brand-home-link');
  if (brandHome) {
    brandHome.addEventListener('click', (e) => {
      e.preventDefault();
      closeSection();
    });
  }

  // Explore: a labeled key opens its section. Play: keys only make music.
  const modeHint = document.getElementById('mode-hint');
  const modeBtns = Array.from(document.querySelectorAll('.mode-btn'));

  if (prefs.get('tried-play') === '1') rootHtml.classList.add('has-tried-play');

  function setMode(mode) {
    freePlayLocked = mode === 'play';
    if (freePlayLocked && !rootHtml.classList.contains('has-tried-play')) {
      rootHtml.classList.add('has-tried-play');
      prefs.set('tried-play', '1');
    }
    rootHtml.classList.toggle('is-play-mode', freePlayLocked);
    modeBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    if (lesson && !freePlayLocked) endLesson();
    if (modeHint) modeHint.textContent = freePlayLocked ? PLAY_HINT : EXPLORE_HINT;
    if (!lesson) sayLesson(LESSON_INVITE);
  }

  modeBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  function setSustain(on) {
    piano.sustain = on;
    if (btnSustain) btnSustain.setAttribute('aria-pressed', String(on));
    const sustainLabel = document.getElementById('sustain-label');
    if (sustainLabel) sustainLabel.textContent = on ? 'Sustain: On' : 'Sustain: Off';
    piano.updateMix();
  }

  if (btnSustain) btnSustain.addEventListener('click', () => setSustain(!piano.sustain));

  if (btnTheme) {
    btnTheme.addEventListener('click', () => {
      applyTheme(rootHtml.getAttribute('data-theme') === 'ivory' ? 'night' : 'ivory', true);
    });
  }

  if (btnMute) {
    btnMute.addEventListener('click', () => setMuted(!piano.muted, true));
  }

  document.querySelectorAll('.song-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleSong(btn.dataset.song);
    });
  });

  /* ------------------------------------------------------------------------
     11. Rehearsal List & Song Requests (data/setlist.json)
         Nothing a visitor types is ever shown on the site. A request is only
         sent to Tony; it joins the public list when he adds it to the JSON
         file himself, which is the approval step.
     ------------------------------------------------------------------------ */
  const practiceList = document.getElementById('practice-list');
  const requestList = document.getElementById('request-list');
  const requestForm = document.getElementById('request-form');
  const requestStatus = document.getElementById('request-status');

  const requestInbox = { endpoint: '', accessKey: '', email: 'tony.chen.swe@gmail.com' };
  const REQUEST_TAGS = { played: 'Played', learning: 'Learning', queued: 'Queued' };

  const tidy = (value, max) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);

  // Only plain https links from the data file become links
  function safeLink(value) {
    try {
      const url = new URL(String(value));
      return url.protocol === 'https:' ? url.href : null;
    } catch (_) {
      return null;
    }
  }

  function setlistRow({ title, sub, note, tag, link }) {
    const li = document.createElement('li');
    li.className = 'setlist-item';

    const main = document.createElement('span');
    main.className = 'setlist-main';
    const href = link ? safeLink(link) : null;
    const titleEl = document.createElement(href ? 'a' : 'span');
    titleEl.className = 'setlist-title';
    titleEl.textContent = title;
    if (href) {
      titleEl.href = href;
      titleEl.target = '_blank';
      titleEl.rel = 'noopener noreferrer';
    }
    main.appendChild(titleEl);
    if (sub) {
      const subEl = document.createElement('span');
      subEl.className = 'setlist-sub';
      subEl.textContent = sub;
      main.appendChild(subEl);
    }
    // A small third line, used for who asked for a song
    if (note) {
      const noteEl = document.createElement('span');
      noteEl.className = 'setlist-note';
      noteEl.textContent = note;
      main.appendChild(noteEl);
    }
    li.appendChild(main);

    if (tag) {
      const tagEl = document.createElement('span');
      tagEl.className = 'setlist-tag';
      tagEl.textContent = tag;
      li.appendChild(tagEl);
    }
    return li;
  }

  function fillSetlist(listEl, rows, makeRow = setlistRow) {
    if (!listEl || !rows.length) return; // keep the built-in empty message
    listEl.textContent = '';
    rows.forEach((row) => listEl.appendChild(makeRow(row)));
  }

  // The piece on the stand gets a fuller card: a ticking metronome, how many days it has been
  // worked on, and how far along it is. In the data file: "step" is 1 to 4 (see below),
  // "started" is the day work began (YYYY-MM-DD), and "for" is who it is being learned for.
  const PRACTICE_STEPS = ['Learning the notes', 'Hands together', 'Up to tempo', 'Ready to record'];
  const METRONOME_SVG = '<svg class="metronome" viewBox="0 0 32 36" aria-hidden="true">'
    + '<path class="metronome-body" d="M11 3h10l6 28a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/>'
    + '<g class="metronome-arm"><line x1="16" y1="28" x2="16" y2="5"/><rect x="13.2" y="10" width="5.6" height="4.6" rx="1"/></g>'
    + '<path class="metronome-foot" d="M6 26h20l1 5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/></svg>';

  // Day 1 is the day work started; counted in the visitor's own calendar days
  function dayOnStand(started) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(started || ''));
    if (!m) return 0;
    const from = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((today - from) / 86400000) + 1;
    return days >= 1 && days < 10000 ? days : 0;
  }

  function practiceRow({ title, sub, forWhom, started, step, tag, link }) {
    const li = document.createElement('li');
    li.className = 'setlist-item practice-card';

    const head = document.createElement('div');
    head.className = 'practice-head';
    head.insertAdjacentHTML('afterbegin', METRONOME_SVG);

    const main = document.createElement('span');
    main.className = 'setlist-main';
    const href = link ? safeLink(link) : null;
    const titleEl = document.createElement(href ? 'a' : 'span');
    titleEl.className = 'setlist-title';
    titleEl.textContent = title;
    if (href) {
      titleEl.href = href;
      titleEl.target = '_blank';
      titleEl.rel = 'noopener noreferrer';
    }
    main.appendChild(titleEl);
    if (sub) {
      const subEl = document.createElement('span');
      subEl.className = 'setlist-sub';
      subEl.textContent = sub;
      main.appendChild(subEl);
    }
    if (forWhom) {
      const noteEl = document.createElement('span');
      noteEl.className = 'setlist-note';
      noteEl.textContent = `For ${forWhom}`;
      main.appendChild(noteEl);
    }
    head.appendChild(main);

    const day = dayOnStand(started);
    if (day) {
      const dayEl = document.createElement('span');
      dayEl.className = 'practice-day';
      dayEl.innerHTML = '<span class="practice-day-label">Day</span>';
      const num = document.createElement('span');
      num.className = 'practice-day-num';
      num.textContent = String(day);
      dayEl.appendChild(num);
      dayEl.title = `On the stand since ${started}`;
      head.appendChild(dayEl);
    } else if (tag && !step) {
      const tagEl = document.createElement('span');
      tagEl.className = 'setlist-tag';
      tagEl.textContent = tag;
      head.appendChild(tagEl);
    }
    li.appendChild(head);

    // Four steps, with the ones reached filled in and only the current one named
    if (step) {
      const track = document.createElement('div');
      track.className = 'practice-track';
      track.setAttribute('role', 'img');
      track.setAttribute('aria-label', `Step ${step} of ${PRACTICE_STEPS.length}: ${PRACTICE_STEPS[step - 1]}`);
      PRACTICE_STEPS.forEach((name, i) => {
        const seg = document.createElement('span');
        seg.className = 'practice-seg' + (i < step ? ' is-done' : '') + (i === step - 1 ? ' is-now' : '');
        seg.title = name;
        track.appendChild(seg);
      });
      li.appendChild(track);

      const label = document.createElement('p');
      label.className = 'practice-step';
      label.setAttribute('aria-hidden', 'true');
      label.textContent = `Step ${step} of ${PRACTICE_STEPS.length} \u00B7 ${PRACTICE_STEPS[step - 1]}`;
      li.appendChild(label);
    }
    return li;
  }

  function renderSetlist(data) {
    const practicing = Array.isArray(data.practicing) ? data.practicing : [];
    fillSetlist(practiceList, practicing
      .map((p) => {
        const step = Math.round(Number(p.step));
        return {
          title: tidy(p.title, 90),
          sub: tidy(p.composer, 70),
          forWhom: tidy(p.for, 40),
          started: tidy(p.started, 10),
          step: step >= 1 && step <= PRACTICE_STEPS.length ? step : 0,
          tag: tidy(p.stage, 24),
          link: p.link
        };
      })
      .filter((row) => row.title), practiceRow);

    // Newest request first: the file is added to at the end
    const requests = (Array.isArray(data.requests) ? data.requests : []).slice().reverse();
    const requestCount = document.getElementById('request-count');
    if (requestCount && requests.length) requestCount.textContent = `\u00B7 ${requests.length}`;
    fillSetlist(requestList, requests
      .map((r) => {
        const artist = tidy(r.artist, 70);
        const from = tidy(r.from, 40);
        return {
          title: tidy(r.song, 90),
          sub: artist,
          note: from ? `Requested by ${from}` : '',
          tag: REQUEST_TAGS[String(r.status || 'queued').toLowerCase()] || REQUEST_TAGS.queued,
          link: r.link
        };
      })
      .filter((row) => row.title));

    if (typeof data.requestEndpoint === 'string' && safeLink(data.requestEndpoint)) {
      requestInbox.endpoint = safeLink(data.requestEndpoint);
    }
    // Some form services (Web3Forms, for one) identify the inbox by a key sent with the request
    if (typeof data.requestAccessKey === 'string') requestInbox.accessKey = tidy(data.requestAccessKey, 80);
    if (typeof data.requestEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.requestEmail)) {
      requestInbox.email = data.requestEmail;
    }
  }

  fetch('data/setlist.json', { cache: 'no-cache' })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
    .then(renderSetlist)
    .catch(() => {
      // Opened straight from disk or the file is missing: the empty messages stay
    });

  if (requestForm) {
    // problem = true colours the message so a failure is not mistaken for the thank-you
    const say = (text, problem = false) => {
      if (!requestStatus) return;
      requestStatus.textContent = text;
      requestStatus.classList.toggle('is-problem', problem);
    };

    // One request a day per browser. This is a courtesy limit, not security: it stops casual
    // repeat-sending. The real safeguards are that nothing is published without approval,
    // the bot trap field, and the form service's own spam filtering.
    const DAY_MS = 24 * 60 * 60 * 1000;
    const sentRecently = () => Date.now() - Number(prefs.get('last-request') || 0) < DAY_MS;
    const markSent = () => prefs.set('last-request', String(Date.now()));
    const THANKS = 'Thank you! I look forward to playing your piece :)';

    let sending = false;

    requestForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (sending) return; // one at a time, however the form was submitted
      const songInput = requestForm.elements.song;
      const song = tidy(songInput.value, 80);
      const artist = tidy(requestForm.elements.artist.value, 60);
      const from = tidy(requestForm.elements.from.value, 40);
      const emailInput = requestForm.elements.email;
      const email = tidy(emailInput.value, 120);

      if (!song) {
        songInput.setAttribute('aria-invalid', 'true');
        songInput.focus();
        say('Tell me the song first.', true);
        return;
      }
      songInput.removeAttribute('aria-invalid');

      // The email is optional, but one that is given has to look like an address
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        emailInput.setAttribute('aria-invalid', 'true');
        emailInput.focus();
        say("That email doesn't look right. Fix it, or leave it empty.", true);
        return;
      }
      emailInput.removeAttribute('aria-invalid');

      // A filled trap field means a bot: accept it quietly and send nothing
      if (requestForm.elements.confirm_request.value) {
        requestForm.reset();
        say(THANKS);
        return;
      }

      if (sentRecently()) {
        say('Perfection takes practice. Yours is on the stand. Come back tomorrow \u{1FAE1}');
        return;
      }

      // Safety net: hand the request to the visitor's email app, addressed to Tony
      const openEmail = () => {
        const subject = `Song request: ${song}`;
        const body = [`Song: ${song}`, artist ? `Artist: ${artist}` : '', from ? `From: ${from}` : '', email ? `Email: ${email}` : ''].filter(Boolean).join('\n');
        window.location.href = `mailto:${requestInbox.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      };

      if (!requestInbox.endpoint) {
        openEmail();
        say('Your email app should open with the request filled in. Send it to finish; it joins the program once I approve it.');
        return;
      }

      const button = requestForm.querySelector('button[type="submit"]');
      sending = true;
      if (button) button.disabled = true;
      say('Sending...');

      // Sent as an ordinary form post, which is the format the form service accepts
      const fields = new URLSearchParams({
        song,
        artist: artist || '(not given)',
        from: from || '(anonymous)',
        _subject: `Song request: ${song}`,
        _template: 'table'
      });
      // Named "email" so that replying to the notification writes straight back to the visitor
      if (email) fields.set('email', email);
      if (requestInbox.accessKey) fields.set('access_key', requestInbox.accessKey);

      const chime = () => {
        piano.playNote(523.25, 0.58, 0, null);
        piano.playNote(659.25, 0.64, 0.11, null);
      };

      // The service delivers reliably but can take up to a minute to say so. The request keeps
      // going in the background (even if the visitor leaves the page); the visitor only waits
      // a few seconds before being thanked. The button stays disabled while it is being sent,
      // and after that the one-a-day limit takes over.
      let settled = false;
      const finish = (text) => {
        settled = true;
        sending = false;
        requestForm.reset();
        markSent();
        say(text);
        chime();
        if (button) button.disabled = false;
      };
      const patience = setTimeout(() => {
        if (!settled) finish(THANKS);
      }, 6000);

      fetch(requestInbox.endpoint, { method: 'POST', headers: { Accept: 'application/json' }, body: fields, keepalive: true })
        .then(async (res) => {
          const reply = await res.json().catch(() => ({}));
          if (!res.ok || String(reply.success) === 'false') throw new Error(String(res.status));
          clearTimeout(patience);
          if (!settled) finish(THANKS);
        })
        .catch(() => {
          clearTimeout(patience);
          // The service refused it: undo the daily limit and put the request back so nothing is lost
          prefs.set('last-request', '0');
          sending = false;
          if (button) button.disabled = false;
          if (settled) {
            requestForm.elements.song.value = song;
            requestForm.elements.artist.value = artist;
            requestForm.elements.from.value = from;
            requestForm.elements.email.value = email;
            say("Sorry, that request didn't reach me after all. I've put it back in the form: please press Send request again.", true);
            return;
          }
          settled = true;
          openEmail();
          say("The request service didn't accept it, so your email app should open with it filled in instead.", true);
        });
    });
  }

  /* ------------------------------------------------------------------------
     Visit counts, shown only when the address ends in ?stats
     ------------------------------------------------------------------------ */
  if (statsMode) {
    const panel = document.createElement('aside');
    panel.className = 'stats-panel';
    panel.setAttribute('aria-label', 'Visit counts');
    const heading = document.createElement('p');
    heading.className = 'stats-heading';
    heading.textContent = 'Audience';
    const total = document.createElement('p');
    total.className = 'stats-total';
    total.textContent = '\u2026';
    const list = document.createElement('ul');
    list.className = 'stats-list';
    const more = document.createElement('a');
    more.className = 'stats-link';
    more.href = STATS_SITE;
    more.target = '_blank';
    more.rel = 'noopener noreferrer';
    more.textContent = 'Open dashboard';
    panel.append(heading, total, list, more);
    document.body.appendChild(panel);

    // A path nobody has visited yet has no count to give: that reads as zero
    // The counting service keeps each answer for up to four hours, per exact address asked for.
    // Asking for "everything up to" a different far-off date each time gives the same count
    // under a new address, so the answer is worked out afresh. Only this owner's panel does it.
    const farOff = new Date(Date.now() + (400 + Math.floor(Math.random() * 3600)) * 86400000).toISOString().slice(0, 10);
    const countFor = (path) => fetch(`${STATS_SITE}/counter/${encodeURIComponent(path)}.json?end=${farOff}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { count: '0' }))
      .then((data) => String(data.count || '0'))
      .catch(() => null);

    // Read from the home page's own count: the service's grand total is refreshed far less often
    countFor('/').then((count) => {
      total.textContent = count === null ? 'Counts unavailable' : `${count} visits`;
    });
    Object.keys(SECTION_META).forEach((id) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = SECTION_META[id].title;
      const num = document.createElement('span');
      num.textContent = '\u2026';
      li.append(name, num);
      list.appendChild(li);
      countFor(`section-${id}`).then((count) => {
        num.textContent = count === null ? '?' : count;
      });
    });
  }

  /* ------------------------------------------------------------------------
     12. Start-Up: restore saved settings, then open a deep-linked section
     ------------------------------------------------------------------------ */
  applyTheme(rootHtml.getAttribute('data-theme'), false);
  setMuted(prefs.get('muted') === '1', false);

  const initialSection = sectionFromLocation();
  if (initialSection) {
    showSection(initialSection, { burst: false, focus: false });
  }
})();
