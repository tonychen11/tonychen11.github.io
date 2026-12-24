/* ==========================================================================
   Tony Chen — The Grand Octave
   Polyphonic Web Audio Grand/Felt Piano Engine, String Physics & Choreography
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     1. Acoustic Grand & Felt Piano Synthesizer (Zero external audio dependencies)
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
      this.voicing = 'grand'; // 'grand' | 'felt'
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

      // Master compressor prevents clipping during lush multi-note chords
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
      this.convolver.buffer = this.createConcertHallImpulse(2.15, 2.7);

      this.updateMix();

      this.dryGain.connect(this.compressor);
      this.convolver.connect(this.wetGain);
      this.wetGain.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createHammerNoiseBuffer();
    }

    updateMix() {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const wet = this.voicing === 'felt' ? (this.sustain ? 0.42 : 0.25) : (this.sustain ? 0.30 : 0.16);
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
          // Warm low-passed hall reflection
          const white = Math.random() * 2 - 1;
          prev = prev * 0.72 + white * 0.28;
          data[i] = prev * env * (i < rate * 0.025 ? i / (rate * 0.025) : 1);
        }
      }
      return impulse;
    }

    createHammerNoiseBuffer() {
      const rate = this.ctx.sampleRate;
      const length = Math.floor(rate * 0.045);
      const buf = this.ctx.createBuffer(1, length, rate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < length; i++) {
        const env = Math.exp(-i / (rate * 0.008));
        data[i] = (Math.random() * 2 - 1) * env;
      }
      return buf;
    }

    playNote(freq, velocity = 0.78) {
      if (this.muted) return;
      this.init();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const isFelt = this.voicing === 'felt';
      const decayTime = this.sustain
        ? (isFelt ? 2.85 : 2.55)
        : (isFelt ? 1.05 : 0.88);

      // Voice summation & dynamic low-pass key-strike filter
      const voiceFilter = this.ctx.createBiquadFilter();
      voiceFilter.type = 'lowpass';
      const peakCutoff = isFelt
        ? Math.min(1350, freq * 3.1 + 260)
        : Math.min(3900, freq * 6.8 + 700);
      const settleCutoff = isFelt
        ? Math.max(280, freq * 1.45)
        : Math.max(520, freq * 2.3);

      voiceFilter.frequency.setValueAtTime(peakCutoff, now);
      voiceFilter.frequency.exponentialRampToValueAtTime(settleCutoff, now + decayTime * 0.72);
      voiceFilter.Q.setValueAtTime(isFelt ? 0.6 : 0.9, now);

      const voiceGain = this.ctx.createGain();
      const amp = Math.max(0.12, Math.min(1, velocity)) * (isFelt ? 0.31 : 0.27);
      voiceGain.gain.setValueAtTime(0.0001, now);
      voiceGain.gain.linearRampToValueAtTime(amp, now + (isFelt ? 0.009 : 0.004));
      voiceGain.gain.exponentialRampToValueAtTime(amp * 0.42, now + 0.22);
      voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + decayTime);

      voiceFilter.connect(voiceGain);
      voiceGain.connect(this.dryGain);
      voiceGain.connect(this.convolver);

      // Acoustic piano partials with slight natural string inharmonicity & unison detuning
      const partials = isFelt
        ? [
            { mult: 1.0, detune: -1.1, gain: 0.72, type: 'triangle', durScale: 1.0 },
            { mult: 1.0, detune: 1.1, gain: 0.55, type: 'sine', durScale: 1.0 },
            { mult: 2.001, detune: 0.4, gain: 0.22, type: 'sine', durScale: 0.62 },
            { mult: 3.004, detune: -0.6, gain: 0.06, type: 'sine', durScale: 0.38 }
          ]
        : [
            { mult: 1.0, detune: -1.3, gain: 0.66, type: 'triangle', durScale: 1.0 },
            { mult: 1.0, detune: 1.3, gain: 0.52, type: 'sine', durScale: 1.0 },
            { mult: 2.001, detune: 0.5, gain: 0.30, type: 'sine', durScale: 0.72 },
            { mult: 3.004, detune: -0.8, gain: 0.13, type: 'sine', durScale: 0.48 },
            { mult: 4.009, detune: 1.0, gain: 0.055, type: 'sine', durScale: 0.30 }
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

      // Physical velvet/wood hammer strike transient
      if (this.noiseBuffer) {
        const hammer = this.ctx.createBufferSource();
        hammer.buffer = this.noiseBuffer;

        const hFilter = this.ctx.createBiquadFilter();
        hFilter.type = 'bandpass';
        hFilter.frequency.setValueAtTime(isFelt ? 380 : 1450, now);
        hFilter.Q.setValueAtTime(isFelt ? 1.1 : 1.6, now);

        const hGain = this.ctx.createGain();
        hGain.gain.setValueAtTime(isFelt ? amp * 0.38 : amp * 0.28, now);
        hGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);

        hammer.connect(hFilter);
        hFilter.connect(hGain);
        hGain.connect(this.dryGain);
        hammer.start(now);
      }
    }
  }

  /* ------------------------------------------------------------------------
     2. Sympathetic Piano Strings Canvas Visualizer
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
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.width = rect.width;
      this.height = rect.height;
      this.drawFrame();
    }

    strike(index, power = 1) {
      if (index < 0 || index >= this.numStrings) return;
      this.strings[index].amp = Math.min(4.2, 2.8 * power);
      this.strings[index].speed = 0.32 + index * 0.025;

      // Subtle sympathetic resonance in fifth (+7 semitones) and octave (+12)
      if (index + 7 < this.numStrings) {
        this.strings[index + 7].amp = Math.max(this.strings[index + 7].amp, 0.85 * power);
      }
      if (index + 12 < this.numStrings) {
        this.strings[index + 12].amp = Math.max(this.strings[index + 12].amp, 1.0 * power);
      }

      if (!this.rafId) {
        this.animate();
      }
    }

    animate() {
      let active = false;
      this.strings.forEach((s) => {
        if (s.amp > 0.02) {
          s.amp *= 0.945;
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

      const padY = 6;
      const usableH = this.height - padY * 2;

      for (let i = 0; i < this.numStrings; i++) {
        const y = padY + (usableH * i) / (this.numStrings - 1);
        const s = this.strings[i];
        const glow = Math.min(1, s.amp / 2.8);

        ctx.beginPath();
        ctx.strokeStyle = glow > 0.03
          ? `rgba(232, 188, 118, ${0.22 + glow * 0.65})`
          : 'rgba(205, 168, 110, 0.14)';
        ctx.lineWidth = glow > 0.05 ? 1.35 : 0.85;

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
     3. Note Metadata, Chord Detector & Expressive Auto-Play Motifs
     ------------------------------------------------------------------------ */
  const NOTE_MAP = {
    'C4':  { freq: 261.63, semi: 0,  string: 0,  label: 'Overture' },
    'C#4': { freq: 277.18, semi: 1,  string: 1,  label: 'Stage Lights' },
    'D4':  { freq: 293.66, semi: 2,  string: 2,  label: 'Stage & Screen' },
    'D#4': { freq: 311.13, semi: 3,  string: 3,  label: 'Damper Pedal' },
    'E4':  { freq: 329.63, semi: 4,  string: 4,  label: 'Systems' },
    'F4':  { freq: 349.23, semi: 5,  string: 5,  label: 'Builds' },
    'F#4': { freq: 369.99, semi: 6,  string: 6,  label: 'Nocturne' },
    'G4':  { freq: 392.00, semi: 7,  string: 7,  label: 'Roots' },
    'G#4': { freq: 415.30, semi: 8,  string: 8,  label: 'Voicing' },
    'A4':  { freq: 440.00, semi: 9,  string: 9,  label: 'Concert Pitch' },
    'A#4': { freq: 466.16, semi: 10, string: 10, label: 'Liner Note' },
    'B4':  { freq: 493.88, semi: 11, string: 11, label: 'Encore' },
    'C5':  { freq: 523.25, semi: 12, string: 12, label: 'Resolution' }
  };

  const MOTIFS = {
    chopin: {
      title: 'Chopin — Nocturne Phrase',
      steps: [
        { note: 'E4', time: 0,    vel: 0.72, hold: 280 },
        { note: 'C5', time: 340,  vel: 0.88, hold: 520 },
        { note: 'B4', time: 920,  vel: 0.74, hold: 260 },
        { note: 'A4', time: 1220, vel: 0.76, hold: 300 },
        { note: 'G4', time: 1560, vel: 0.80, hold: 460 },
        { note: 'F4', time: 2080, vel: 0.70, hold: 260 },
        { note: 'E4', time: 2380, vel: 0.76, hold: 320 },
        { note: 'D4', time: 2740, vel: 0.72, hold: 320 },
        { note: 'C4', time: 3120, vel: 0.68, hold: 620 },
        { note: 'E4', time: 3180, vel: 0.64, hold: 600 },
        { note: 'G4', time: 3240, vel: 0.68, hold: 580 }
      ]
    },
    debussy: {
      title: 'Debussy — Clair de Lune Thirds',
      steps: [
        { note: 'A4', time: 0,    vel: 0.72, hold: 420 },
        { note: 'C5', time: 35,   vel: 0.78, hold: 420 },
        { note: 'G4', time: 520,  vel: 0.68, hold: 420 },
        { note: 'B4', time: 550,  vel: 0.74, hold: 420 },
        { note: 'F4', time: 1060, vel: 0.68, hold: 400 },
        { note: 'A4', time: 1090, vel: 0.72, hold: 400 },
        { note: 'E4', time: 1560, vel: 0.66, hold: 420 },
        { note: 'G4', time: 1590, vel: 0.72, hold: 420 },
        { note: 'D4', time: 2080, vel: 0.64, hold: 420 },
        { note: 'F4', time: 2110, vel: 0.70, hold: 420 },
        { note: 'C4', time: 2640, vel: 0.66, hold: 700 },
        { note: 'E4', time: 2700, vel: 0.70, hold: 680 },
        { note: 'G4', time: 2760, vel: 0.72, hold: 660 }
      ]
    },
    jazz: {
      title: 'Warm Late-Night Cmaj9 Voicing',
      steps: [
        { note: 'C4', time: 0,    vel: 0.74, hold: 650 },
        { note: 'E4', time: 110,  vel: 0.72, hold: 620 },
        { note: 'G4', time: 220,  vel: 0.75, hold: 600 },
        { note: 'B4', time: 330,  vel: 0.78, hold: 580 },
        { note: 'D4', time: 460,  vel: 0.70, hold: 540 },
        { note: 'A4', time: 760,  vel: 0.68, hold: 520 },
        { note: 'C5', time: 1040, vel: 0.82, hold: 760 }
      ]
    }
  };

  const LINER_NOTES = [
    'Liner note · Cast as a pianist on Season 3 of TV\'s Doc — playing between "Rolling!" and "Cut!"',
    'Liner note · Built AlgoGen to drill Rubik\'s Cube CFOP last-layer algorithms into muscle memory.',
    'Liner note · Favorite late-night ritual: Chopin nocturnes on felt piano after shipping clean backend code.',
    'Liner note · Built GlideGuide to make youth figure skating levels warmer and easier for families to navigate.'
  ];

  const CHORD_SIGNATURES = [
    { name: 'C MAJOR',     semis: [0, 4, 7] },
    { name: 'C MAJ7',      semis: [0, 4, 7, 11] },
    { name: 'D MINOR',     semis: [2, 5, 9] },
    { name: 'E MINOR',     semis: [4, 7, 11] },
    { name: 'F MAJOR',     semis: [5, 9, 12] },
    { name: 'F MAJOR',     semis: [0, 5, 9] },
    { name: 'G6 / E MIN7', semis: [2, 4, 7, 11] },
    { name: 'A MINOR',     semis: [0, 4, 9] },
    { name: 'D# MAJOR',    semis: [3, 7, 10] },
    { name: 'F# MAJOR',    semis: [1, 6, 10] },
    { name: 'OCTAVE C',    semis: [0, 12] }
  ];

  /* ------------------------------------------------------------------------
     4. Controller Wiring
     ------------------------------------------------------------------------ */
  const piano = new PianoEngine();
  const stringsViz = new StringsVisualizer(document.getElementById('strings-canvas'));

  const readoutBox = document.getElementById('acoustic-readout');
  const readoutText = document.getElementById('readout-text');
  const chordDetectorEl = document.getElementById('chord-detector');
  const whisperEl = document.getElementById('stage-whisper');

  const btnVoicing = document.getElementById('btn-voicing');
  const voicingLabel = document.getElementById('voicing-label');
  const btnSustain = document.getElementById('btn-sustain');
  const btnTheme = document.getElementById('btn-theme');
  const themeLabel = document.getElementById('theme-label');
  const btnMute = document.getElementById('btn-mute');
  const muteLabel = document.getElementById('mute-label');

  const allKeyBtns = Array.from(document.querySelectorAll('.piano-key'));
  const keyByNote = new Map();
  const keyByShortcut = new Map();

  allKeyBtns.forEach((btn) => {
    keyByNote.set(btn.dataset.note, btn);
    if (btn.dataset.key) {
      keyByShortcut.set(btn.dataset.key.toLowerCase(), btn);
    }
  });

  let recentNotes = [];
  let readoutTimer = null;
  let whisperTimer = null;
  let motifTimers = [];
  let motifCycleIdx = 0;
  let linerIdx = 0;

  function showWhisper(text) {
    if (!whisperEl) return;
    whisperEl.textContent = text;
    whisperEl.classList.add('is-visible');
    clearTimeout(whisperTimer);
    whisperTimer = setTimeout(() => {
      whisperEl.classList.remove('is-visible');
    }, 4400);
  }

  function updateReadout(noteName, customSuffix) {
    const info = NOTE_MAP[noteName];
    if (!info || !readoutText) return;
    const modeLabel = piano.muted
      ? 'Muted'
      : (piano.voicing === 'felt' ? 'Felt Piano' : 'Concert Grand');
    readoutText.textContent = `${noteName} · ${info.freq.toFixed(1)} Hz · ${customSuffix || modeLabel}`;

    if (readoutBox) {
      readoutBox.classList.add('is-sounding');
      clearTimeout(readoutTimer);
      readoutTimer = setTimeout(() => readoutBox.classList.remove('is-sounding'), 360);
    }
  }

  function detectChord(noteName) {
    const info = NOTE_MAP[noteName];
    if (!info || !chordDetectorEl) return;
    const now = performance.now();
    recentNotes.push({ semi: info.semi, time: now, note: noteName });
    recentNotes = recentNotes.filter((n) => now - n.time < 700);

    const uniqueSemis = Array.from(new Set(recentNotes.map((n) => n.semi))).sort((a, b) => a - b);

    let matched = null;
    for (const sig of CHORD_SIGNATURES) {
      if (sig.semis.every((s) => uniqueSemis.includes(s)) && sig.semis.length >= 2) {
        if (!matched || sig.semis.length > matched.semis.length) {
          matched = sig;
        }
      }
    }

    if (matched) {
      chordDetectorEl.textContent = `CHORD · ${matched.name}`;
    } else {
      chordDetectorEl.textContent = `${noteName} · ${info.label.toUpperCase()}`;
    }
  }

  function animateKeyPress(noteName, holdMs = 210) {
    const btn = keyByNote.get(noteName);
    if (!btn) return;
    btn.classList.add('is-pressed');
    setTimeout(() => {
      btn.classList.remove('is-pressed');
    }, holdMs);
  }

  function triggerNote(noteName, options = {}) {
    const {
      velocity = 0.8,
      holdMs = 220,
      navigate = false,
      runAction = false
    } = options;

    const info = NOTE_MAP[noteName];
    if (!info) return;

    piano.playNote(info.freq, velocity);
    stringsViz.strike(info.string, velocity);
    animateKeyPress(noteName, holdMs);
    updateReadout(noteName);
    detectChord(noteName);

    const btn = keyByNote.get(noteName);
    if (!btn) return;

    if (navigate && btn.dataset.target) {
      const targetEl = document.querySelector(btn.dataset.target);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        targetEl.classList.add('is-resonating');
        setTimeout(() => targetEl.classList.remove('is-resonating'), 1100);
      }
    }

    if (runAction && btn.dataset.action) {
      handleKeyAction(btn.dataset.action);
    }
  }

  function stopActiveMotif() {
    motifTimers.forEach((id) => clearTimeout(id));
    motifTimers = [];
    document.querySelectorAll('.motif-btn').forEach((b) => b.classList.remove('is-playing'));
  }

  function playMotif(motifKey) {
    const motif = MOTIFS[motifKey];
    if (!motif) return;
    stopActiveMotif();

    const activeBtn = document.querySelector(`.motif-btn[data-motif="${motifKey}"]`);
    if (activeBtn) activeBtn.classList.add('is-playing');

    showWhisper(`Playing: ${motif.title}`);

    let maxEnd = 0;
    motif.steps.forEach((step) => {
      maxEnd = Math.max(maxEnd, step.time + step.hold);
      const tId = setTimeout(() => {
        triggerNote(step.note, {
          velocity: step.vel,
          holdMs: step.hold,
          navigate: false,
          runAction: false
        });
      }, step.time);
      motifTimers.push(tId);
    });

    const endId = setTimeout(() => {
      if (activeBtn) activeBtn.classList.remove('is-playing');
    }, maxEnd + 120);
    motifTimers.push(endId);
  }

  function toggleTheme(announce = true) {
    const root = document.documentElement;
    const next = root.getAttribute('data-theme') === 'ivory' ? 'night' : 'ivory';
    root.setAttribute('data-theme', next);
    const isIvory = next === 'ivory';
    if (btnTheme) btnTheme.setAttribute('aria-pressed', String(isIvory));
    if (themeLabel) themeLabel.textContent = isIvory ? 'Ivory' : 'Night';
    if (announce) {
      showWhisper(isIvory ? 'Stage lighting: Warm Archival Ivory' : 'Stage lighting: Steinway Concert Night');
    }
  }

  function toggleSustain(announce = true) {
    piano.sustain = !piano.sustain;
    piano.updateMix();
    if (btnSustain) btnSustain.setAttribute('aria-pressed', String(piano.sustain));
    if (announce) {
      showWhisper(piano.sustain ? 'Damper pedal engaged — warm hall sustain' : 'Damper pedal released — crisp parlor decay');
    }
  }

  function toggleVoicing(announce = true) {
    piano.voicing = piano.voicing === 'grand' ? 'felt' : 'grand';
    piano.updateMix();
    const isFelt = piano.voicing === 'felt';
    if (btnVoicing) btnVoicing.setAttribute('aria-pressed', String(isFelt));
    if (voicingLabel) voicingLabel.textContent = isFelt ? 'Felt' : 'Grand';
    if (announce) {
      showWhisper(isFelt ? 'Voicing: Intimate Late-Night Felt Piano' : 'Voicing: Concert Grand Piano');
    }
  }

  function toggleMute() {
    piano.muted = !piano.muted;
    const soundOn = !piano.muted;
    if (btnMute) btnMute.setAttribute('aria-pressed', String(soundOn));
    if (muteLabel) muteLabel.textContent = soundOn ? 'Sound On' : 'Muted';
    showWhisper(soundOn ? 'Piano audio active' : 'Piano audio muted — visual resonance still active');
  }

  function handleKeyAction(action) {
    switch (action) {
      case 'toggle-theme':
        toggleTheme(true);
        break;
      case 'toggle-sustain':
        toggleSustain(true);
        break;
      case 'play-chopin':
        playMotif('chopin');
        break;
      case 'toggle-voicing':
        toggleVoicing(true);
        break;
      case 'motif-cycle': {
        const keys = ['chopin', 'debussy', 'jazz'];
        const pick = keys[motifCycleIdx % keys.length];
        motifCycleIdx += 1;
        playMotif(pick);
        break;
      }
      case 'liner-note': {
        const noteText = LINER_NOTES[linerIdx % LINER_NOTES.length];
        linerIdx += 1;
        showWhisper(noteText);
        // Gentle supporting fifth shimmer
        setTimeout(() => triggerNote('D4', { velocity: 0.55, holdMs: 320 }), 95);
        setTimeout(() => triggerNote('F4', { velocity: 0.58, holdMs: 360 }), 190);
        break;
      }
      case 'bloom': {
        showWhisper('Cmaj9 Resolution');
        ['C4', 'E4', 'G4', 'B4', 'C5'].forEach((n, idx) => {
          setTimeout(() => {
            triggerNote(n, { velocity: 0.62 + idx * 0.04, holdMs: 420 });
          }, idx * 70);
        });
        break;
      }
      default:
        break;
    }
  }

  /* ------------------------------------------------------------------------
     5. DOM Event Listeners (Piano Keys, Laptop Keyboard, Motifs, Cards)
     ------------------------------------------------------------------------ */
  allKeyBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      stopActiveMotif();
      triggerNote(btn.dataset.note, {
        velocity: 0.82,
        holdMs: 250,
        navigate: true,
        runAction: true
      });
    });
  });

  // Laptop keyboard free-play (A W S E D F T G Y H U J K)
  const heldKeys = new Set();
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = document.activeElement ? document.activeElement.tagName : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const k = e.key.toLowerCase();
    if (heldKeys.has(k)) return;

    const btn = keyByShortcut.get(k);
    if (!btn) return;

    heldKeys.add(k);
    stopActiveMotif();

    // Free-play on laptop keys plays notes & black-key modifiers without jerking page scroll
    const isModifier = btn.classList.contains('black-key') || btn.dataset.action === 'bloom';
    triggerNote(btn.dataset.note, {
      velocity: 0.80,
      holdMs: 240,
      navigate: false,
      runAction: isModifier
    });
  });

  window.addEventListener('keyup', (e) => {
    heldKeys.delete(e.key.toLowerCase());
  });

  // Top console controls
  if (btnVoicing) btnVoicing.addEventListener('click', () => { toggleVoicing(true); triggerNote('G#4', { velocity: 0.65 }); });
  if (btnSustain) btnSustain.addEventListener('click', () => { toggleSustain(true); triggerNote('D#4', { velocity: 0.65 }); });
  if (btnTheme) btnTheme.addEventListener('click', () => { toggleTheme(true); triggerNote('C#4', { velocity: 0.65 }); });
  if (btnMute) btnMute.addEventListener('click', () => toggleMute());

  // Motif auto-play buttons
  document.querySelectorAll('.motif-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      playMotif(btn.dataset.motif);
    });
  });

  // Stage section "Hear a Motif Above" button
  const hearStageBtn = document.getElementById('btn-hear-stage-motif');
  if (hearStageBtn) {
    hearStageBtn.addEventListener('click', () => {
      document.getElementById('top')?.scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => playMotif('debussy'), 420);
    });
  }

  // Movement header circular note badges
  document.querySelectorAll('[data-play-note]').forEach((badge) => {
    badge.addEventListener('click', () => {
      triggerNote(badge.dataset.playNote, { velocity: 0.78, holdMs: 260 });
    });
  });

  // Harmonic stack chips (pentatonic/harmonic plucks)
  document.querySelectorAll('.harmonic-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const freq = parseFloat(chip.dataset.chipFreq || '440');
      piano.playNote(freq, 0.66);
      stringsViz.strike(Math.floor(Math.random() * 13), 0.65);
      chip.classList.add('is-plucked');
      setTimeout(() => chip.classList.remove('is-plucked'), 320);
      if (readoutText) {
        readoutText.textContent = `${chip.textContent.trim()} · ${freq.toFixed(1)} Hz`;
      }
    });
  });

  // Subtle harmonic pluck when clicking impact cards
  document.querySelectorAll('[data-pluck-freq]').forEach((card) => {
    card.addEventListener('pointerdown', () => {
      const freq = parseFloat(card.dataset.pluckFreq || '440');
      piano.playNote(freq, 0.45);
    });
  });

  // Inline YouTube player for Doc Season 3 clip
  const watchDocBtn = document.getElementById('btn-watch-doc-inline');
  const docMediaContainer = document.getElementById('doc-s3-media');
  if (watchDocBtn && docMediaContainer) {
    watchDocBtn.addEventListener('click', () => {
      const videoId = watchDocBtn.dataset.videoId || 'UmP8oyt6SbY';
      triggerNote('D4', { velocity: 0.62 });
      docMediaContainer.innerHTML = '';
      const iframe = document.createElement('iframe');
      iframe.className = 'stage-embed-frame';
      iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0`;
      iframe.title = 'Tony Chen — Pianist Appearance on Doc Season 3';
      iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
      iframe.allowFullscreen = true;
      docMediaContainer.appendChild(iframe);
      watchDocBtn.querySelector('span').textContent = 'Playing Above';
    });
  }

  // Copy Email button with major-third confirmation chime
  const copyEmailBtn = document.getElementById('btn-copy-email');
  const copyEmailLabel = document.getElementById('copy-email-label');
  if (copyEmailBtn && copyEmailLabel) {
    copyEmailBtn.addEventListener('click', async () => {
      const email = copyEmailBtn.dataset.email || 'tony.chen.swe@gmail.com';
      try {
        await navigator.clipboard.writeText(email);
      } catch (_) {
        const temp = document.createElement('textarea');
        temp.value = email;
        document.body.appendChild(temp);
        temp.select();
        document.execCommand('copy');
        temp.remove();
      }
      piano.playNote(523.25, 0.62);
      setTimeout(() => piano.playNote(659.25, 0.68), 110);
      copyEmailLabel.textContent = `Copied ${email} ✓`;
      setTimeout(() => {
        copyEmailLabel.textContent = 'Copy Email';
      }, 3200);
    });
  }

  /* ------------------------------------------------------------------------
     6. Floating Mini-Octave Dock & Active Movement Scroll Sync
     ------------------------------------------------------------------------ */
  const miniDock = document.getElementById('mini-octave-dock');
  const heroOctave = document.getElementById('grand-octave');
  const miniKeys = Array.from(document.querySelectorAll('.mini-key'));

  miniKeys.forEach((mk) => {
    mk.addEventListener('click', () => {
      const note = mk.dataset.miniNote;
      const target = mk.dataset.miniTarget;
      if (note) {
        triggerNote(note, { velocity: 0.75, holdMs: 220 });
      }
      if (target) {
        document.querySelector(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  if (heroOctave && miniDock && 'IntersectionObserver' in window) {
    const heroObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          miniDock.classList.toggle('is-docked', !entry.isIntersecting);
        });
      },
      { threshold: 0.12 }
    );
    heroObserver.observe(heroOctave);
  }

  const movements = Array.from(document.querySelectorAll('.movement[data-section-note]'));
  if (movements.length && 'IntersectionObserver' in window) {
    const sectionObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const activeNote = entry.target.dataset.sectionNote;

          allKeyBtns.forEach((k) => {
            k.classList.toggle('is-active-section', k.dataset.note === activeNote);
          });

          miniKeys.forEach((mk) => {
            mk.classList.toggle('is-current', mk.dataset.miniNote === activeNote);
          });
        });
      },
      { rootMargin: '-32% 0px -52% 0px', threshold: 0.01 }
    );

    movements.forEach((m) => sectionObserver.observe(m));
  }
})();
