/**
 * Procedural Web Audio synthesizer for the Gothic Art Deco Library Hearth.
 * Zero external audio files — synthesizes hearth rumble, fire crackles,
 * wood pops, rain streaks on leaded glass, distant rolling thunder,
 * interactive fire-poking sounds, and a resonant mechanical grandfather clock tick-tock.
 */
class HearthAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.hearthGain = null;
    this.rainGain = null;
    this.rainHighGain = null;
    this.windGain = null;
    this.thunderBus = null;

    this.noiseBuffer = null;
    this.brownBuffer = null;

    this.enabled = false;
    this.userMuted = false;
    this.clockEnabled = true;
    this.volume = 0.75;
    this.storm = 0.48;

    this.crackleTimer = null;
    this.dropTimer = null;
  }

  init() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();

    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 20;
    compressor.ratio.value = 3.5;
    compressor.attack.value = 0.01;
    compressor.release.value = 0.25;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.0001;
    this.masterGain.connect(compressor);
    compressor.connect(this.ctx.destination);

    this.noiseBuffer = this._createWhiteNoiseBuffer(4);
    this.brownBuffer = this._createBrownNoiseBuffer(4);

    this._setupHearthRumble();
    this._setupRainAndWind();

    this.thunderBus = this.ctx.createGain();
    this.thunderBus.gain.value = 0.9;
    this.thunderBus.connect(this.masterGain);

    this._scheduleCrackle();
    this._scheduleRainDrops();
  }

  _createWhiteNoiseBuffer(seconds) {
    const length = Math.floor(this.ctx.sampleRate * seconds);
    const buffer = this.ctx.createBuffer(2, length, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    return buffer;
  }

  _createBrownNoiseBuffer(seconds) {
    const length = Math.floor(this.ctx.sampleRate * seconds);
    const buffer = this.ctx.createBuffer(2, length, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.025 * white) / 1.025;
        data[i] = Math.max(-1, Math.min(1, last * 3.4));
      }
    }
    return buffer;
  }

  _setupHearthRumble() {
    const rumbleSrc = this.ctx.createBufferSource();
    rumbleSrc.buffer = this.brownBuffer;
    rumbleSrc.loop = true;

    const rumbleLP = this.ctx.createBiquadFilter();
    rumbleLP.type = "lowpass";
    rumbleLP.frequency.value = 140;
    rumbleLP.Q.value = 0.85;

    const lfo = this.ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 0.21;
    const lfoDepth = this.ctx.createGain();
    lfoDepth.gain.value = 32;
    lfo.connect(lfoDepth);
    lfoDepth.connect(rumbleLP.frequency);
    lfo.start();

    const flutterSrc = this.ctx.createBufferSource();
    flutterSrc.buffer = this.brownBuffer;
    flutterSrc.loop = true;
    flutterSrc.playbackRate.value = 1.35;

    const flutterBP = this.ctx.createBiquadFilter();
    flutterBP.type = "bandpass";
    flutterBP.frequency.value = 310;
    flutterBP.Q.value = 0.9;

    const flutterGain = this.ctx.createGain();
    flutterGain.gain.value = 0.13;

    this.hearthGain = this.ctx.createGain();
    this.hearthGain.gain.value = 0.56;

    rumbleSrc.connect(rumbleLP);
    rumbleLP.connect(this.hearthGain);

    flutterSrc.connect(flutterBP);
    flutterBP.connect(flutterGain);
    flutterGain.connect(this.hearthGain);

    this.hearthGain.connect(this.masterGain);

    rumbleSrc.start();
    flutterSrc.start();
  }

  _setupRainAndWind() {
    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = this.noiseBuffer;
    rainSrc.loop = true;

    const rainBP = this.ctx.createBiquadFilter();
    rainBP.type = "bandpass";
    rainBP.frequency.value = 1100;
    rainBP.Q.value = 0.65;

    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.value = 0.0;

    rainSrc.connect(rainBP);
    rainBP.connect(this.rainGain);
    this.rainGain.connect(this.masterGain);
    rainSrc.start();

    const rainHighSrc = this.ctx.createBufferSource();
    rainHighSrc.buffer = this.noiseBuffer;
    rainHighSrc.loop = true;

    const rainHP = this.ctx.createBiquadFilter();
    rainHP.type = "bandpass";
    rainHP.frequency.value = 4100;
    rainHP.Q.value = 0.9;

    this.rainHighGain = this.ctx.createGain();
    this.rainHighGain.gain.value = 0.0;

    rainHighSrc.connect(rainHP);
    rainHP.connect(this.rainHighGain);
    this.rainHighGain.connect(this.masterGain);
    rainHighSrc.start();

    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = this.brownBuffer;
    windSrc.loop = true;

    const windBP = this.ctx.createBiquadFilter();
    windBP.type = "bandpass";
    windBP.frequency.value = 230;
    windBP.Q.value = 2.6;

    const windLfo = this.ctx.createOscillator();
    windLfo.type = "sine";
    windLfo.frequency.value = 0.1;
    const windLfoGain = this.ctx.createGain();
    windLfoGain.gain.value = 90;
    windLfo.connect(windLfoGain);
    windLfoGain.connect(windBP.frequency);
    windLfo.start();

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.0;

    windSrc.connect(windBP);
    windBP.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSrc.start();

    this._applyStormMix();
  }

  async enable(fromUserGesture = true) {
    if (!this.ctx) this.init();
    if (!this.ctx) return false;

    if (this.ctx.state === "suspended" && fromUserGesture) {
      try {
        await this.ctx.resume();
      } catch (_) {
        return false;
      }
    }

    if (this.ctx.state === "running") {
      this.enabled = true;
      this.userMuted = false;
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.volume, now, 0.18);
      this._applyStormMix();
      return true;
    }
    return false;
  }

  disable() {
    this.enabled = false;
    this.userMuted = true;
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(0.0001, now, 0.1);
  }

  async toggle() {
    if (this.enabled) {
      this.disable();
      return false;
    }
    return this.enable(true);
  }

  setClockEnabled(on) {
    this.clockEnabled = Boolean(on);
  }

  setVolume(norm) {
    this.volume = Math.max(0, Math.min(1, norm));
    if (this.ctx && this.masterGain && this.enabled) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.volume, now, 0.06);
    }
  }

  setStorm(norm) {
    this.storm = Math.max(0, Math.min(1, norm));
    this._applyStormMix();
  }

  _applyStormMix() {
    if (!this.ctx || !this.rainGain) return;
    const now = this.ctx.currentTime;
    const s = this.storm;

    const rainBody = s <= 0.01 ? 0 : 0.025 + Math.pow(s, 1.15) * 0.22;
    const rainHigh = s <= 0.05 ? 0 : Math.pow(s, 1.6) * 0.09;
    const windAmt = s <= 0.15 ? 0 : Math.pow((s - 0.15) / 0.85, 1.4) * 0.14;

    this.rainGain.gain.setTargetAtTime(rainBody, now, 0.15);
    this.rainHighGain.gain.setTargetAtTime(rainHigh, now, 0.15);
    this.windGain.gain.setTargetAtTime(windAmt, now, 0.25);
  }

  _scheduleCrackle() {
    const delayMs = 65 + Math.random() * 320;
    this.crackleTimer = setTimeout(() => {
      if (this.enabled && this.ctx && this.ctx.state === "running") {
        const r = Math.random();
        if (r < 0.72) {
          this._playCrackle(0.35 + Math.random() * 0.65);
        } else if (r < 0.94) {
          this._playWoodPop(0.4 + Math.random() * 0.6);
        } else {
          this._playCrackle(0.8);
          setTimeout(() => this._playCrackle(0.55), 35 + Math.random() * 50);
        }
      }
      this._scheduleCrackle();
    }, delayMs);
  }

  _scheduleRainDrops() {
    const baseDelay = Math.max(45, 420 - this.storm * 350);
    const delayMs = baseDelay * (0.5 + Math.random());
    this.dropTimer = setTimeout(() => {
      if (this.enabled && this.storm > 0.05 && this.ctx && this.ctx.state === "running") {
        this._playGlassDrop();
      }
      this._scheduleRainDrops();
    }, delayMs);
  }

  _playCrackle(intensity = 0.6) {
    const now = this.ctx.currentTime;
    const dur = 0.008 + Math.random() * 0.018;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.value = 2200 + Math.random() * 4800;
    hp.Q.value = 1.4 + Math.random() * 2.5;

    const gain = this.ctx.createGain();
    const peak = (0.09 + Math.random() * 0.14) * intensity;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.0018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(hp);
    hp.connect(gain);
    gain.connect(this.masterGain);

    src.start(now, Math.random() * 3.5, dur + 0.01);
  }

  _playWoodPop(intensity = 0.6) {
    const now = this.ctx.currentTime;
    const dur = 0.025 + Math.random() * 0.035;

    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    const startFreq = 420 + Math.random() * 520;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(110 + Math.random() * 80, now + dur);

    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 780 + Math.random() * 600;
    bp.Q.value = 1.8;

    const gain = this.ctx.createGain();
    const peak = (0.12 + Math.random() * 0.16) * intensity;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.0025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  _playGlassDrop() {
    const now = this.ctx.currentTime;
    const dur = 0.012 + Math.random() * 0.016;

    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    const f = 1400 + Math.random() * 1900;
    osc.frequency.setValueAtTime(f, now);
    osc.frequency.exponentialRampToValueAtTime(f * 0.65, now + dur);

    const gain = this.ctx.createGain();
    const peak = 0.012 + this.storm * 0.028;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.005);
  }

  /**
   * Synthesizes a heavy, warm antique grandfather clock tick or tock,
   * synchronized with the swinging pendulum in the library.
   * @param {boolean} isTick true for "tick" (higher), false for "tock" (deeper)
   */
  triggerClockBeat(isTick) {
    if (!this.enabled || !this.clockEnabled || !this.ctx || this.ctx.state !== "running") {
      return;
    }

    const now = this.ctx.currentTime;

    // 1. Crisp mechanical escapement click
    const clickSrc = this.ctx.createBufferSource();
    clickSrc.buffer = this.noiseBuffer;

    const clickBP = this.ctx.createBiquadFilter();
    clickBP.type = "bandpass";
    clickBP.frequency.value = isTick ? 1480 : 1140;
    clickBP.Q.value = 3.2;

    const clickGain = this.ctx.createGain();
    clickGain.gain.setValueAtTime(0.0001, now);
    clickGain.gain.exponentialRampToValueAtTime(isTick ? 0.115 : 0.095, now + 0.0016);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);

    // Subtle stereo panning slightly right where the grandfather clock stands
    const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    if (pan) pan.pan.value = 0.34;

    clickSrc.connect(clickBP);
    clickBP.connect(clickGain);
    if (pan) {
      clickGain.connect(pan);
      pan.connect(this.masterGain);
    } else {
      clickGain.connect(this.masterGain);
    }
    clickSrc.start(now, Math.random() * 3.0, 0.03);

    // 2. Hollow dark-mahogany clock case resonance
    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = "triangle";
    const baseFreq = isTick ? 215 : 178;
    bodyOsc.frequency.setValueAtTime(baseFreq, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(baseFreq * 0.62, now + 0.045);

    const bodyLP = this.ctx.createBiquadFilter();
    bodyLP.type = "lowpass";
    bodyLP.frequency.value = 460;

    const bodyGain = this.ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.exponentialRampToValueAtTime(isTick ? 0.068 : 0.078, now + 0.0025);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);

    bodyOsc.connect(bodyLP);
    bodyLP.connect(bodyGain);
    if (pan) {
      bodyGain.connect(pan);
    } else {
      bodyGain.connect(this.masterGain);
    }

    bodyOsc.start(now);
    bodyOsc.stop(now + 0.06);
  }

  triggerThunder(strength = 0.7, delaySec = 0.65) {
    if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;
    if (this.storm < 0.08) return;

    const start = this.ctx.currentTime + delaySec;
    const scaled = strength * (0.35 + this.storm * 0.85);

    const waves = [
      { offset: 0.0, dur: 2.9, freq: 112, gain: 0.56 * scaled },
      { offset: 0.58, dur: 3.5, freq: 80, gain: 0.42 * scaled },
      { offset: 1.4, dur: 4.2, freq: 56, gain: 0.28 * scaled },
    ];

    for (const w of waves) {
      const t0 = start + w.offset;
      const src = this.ctx.createBufferSource();
      src.buffer = this.brownBuffer;
      src.loop = true;

      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(w.freq * 1.45, t0);
      lp.frequency.exponentialRampToValueAtTime(Math.max(32, w.freq * 0.55), t0 + w.dur);
      lp.Q.value = 1.2;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(w.gain, t0 + 0.18 + Math.random() * 0.16);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + w.dur);

      src.connect(lp);
      lp.connect(g);
      g.connect(this.thunderBus);

      src.start(t0, Math.random() * 2.5, w.dur + 0.05);
    }
  }

  triggerPoke() {
    if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;

    const thud = this.ctx.createOscillator();
    thud.type = "triangle";
    thud.frequency.setValueAtTime(140, now);
    thud.frequency.exponentialRampToValueAtTime(46, now + 0.14);

    const thudGain = this.ctx.createGain();
    thudGain.gain.setValueAtTime(0.0001, now);
    thudGain.gain.exponentialRampToValueAtTime(0.32, now + 0.01);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    thud.connect(thudGain);
    thudGain.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.18);

    const clink = this.ctx.createOscillator();
    clink.type = "sine";
    clink.frequency.setValueAtTime(1580 + Math.random() * 220, now);
    clink.frequency.exponentialRampToValueAtTime(1180, now + 0.08);

    const clinkGain = this.ctx.createGain();
    clinkGain.gain.setValueAtTime(0.0001, now);
    clinkGain.gain.exponentialRampToValueAtTime(0.05, now + 0.003);
    clinkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    clink.connect(clinkGain);
    clinkGain.connect(this.masterGain);
    clink.start(now);
    clink.stop(now + 0.1);

    const whoosh = this.ctx.createBufferSource();
    whoosh.buffer = this.brownBuffer;
    const wFilter = this.ctx.createBiquadFilter();
    wFilter.type = "bandpass";
    wFilter.frequency.setValueAtTime(170, now);
    wFilter.frequency.exponentialRampToValueAtTime(420, now + 0.18);
    wFilter.frequency.exponentialRampToValueAtTime(135, now + 0.65);
    wFilter.Q.value = 0.8;

    const wGain = this.ctx.createGain();
    wGain.gain.setValueAtTime(0.0001, now);
    wGain.gain.linearRampToValueAtTime(0.28, now + 0.12);
    wGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);

    whoosh.connect(wFilter);
    wFilter.connect(wGain);
    wGain.connect(this.masterGain);
    whoosh.start(now, Math.random() * 2.0, 0.75);

    const count = 8 + Math.floor(Math.random() * 6);
    for (let i = 0; i < count; i++) {
      const delay = 25 + i * 38 + Math.random() * 65;
      setTimeout(() => {
        if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;
        if (Math.random() < 0.68) {
          this._playCrackle(0.75 + Math.random() * 0.4);
        } else {
          this._playWoodPop(0.75 + Math.random() * 0.35);
        }
      }, delay);
    }
  }
}

window.HearthAudioEngine = HearthAudioEngine;
