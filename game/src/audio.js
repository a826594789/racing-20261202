// Synthesised sound, WebAudio only, no audio files.
// Engine hum follows speed, drift is filtered noise, scrapes are short
// bursts, and the countdown / lap / finish cues are plain oscillators.
// Everything is a no-op until the first user gesture creates the context,
// and M mutes the master gain. A null-safe stub is returned when the
// browser has no AudioContext (headless tests).
export function createAudio() {
  const api = {
    muted: false,
    ctx: null,
    master: null,
    engineOsc: null,
    engineGain: null,
    noiseBuf: null,
    setMuted(m) {
      api.muted = m;
      if (api.master) api.master.gain.value = m ? 0 : 0.5;
    },
    ensure() {
      if (api.ctx) return;
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        api.ctx = new Ctx();
        api.master = api.ctx.createGain();
        api.master.gain.value = api.muted ? 0 : 0.5;
        api.master.connect(api.ctx.destination);
        // Engine: a sawtooth whose pitch follows speed, through a low-pass.
        api.engineOsc = api.ctx.createOscillator();
        api.engineOsc.type = 'sawtooth';
        api.engineOsc.frequency.value = 55;
        const filter = api.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 900;
        api.engineGain = api.ctx.createGain();
        api.engineGain.gain.value = 0;
        api.engineOsc.connect(filter);
        filter.connect(api.engineGain);
        api.engineGain.connect(api.master);
        api.engineOsc.start();
        // One shared noise buffer for drift / scrape / skid.
        const len = api.ctx.sampleRate * 0.5;
        api.noiseBuf = api.ctx.createBuffer(1, len, api.ctx.sampleRate);
        const data = api.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
      } catch {
        api.ctx = null;
      }
    },
    engine(speed01, racing) {
      if (!api.ctx || !api.engineGain) return;
      const t = api.ctx.currentTime;
      api.engineGain.gain.setTargetAtTime(racing ? 0.05 + speed01 * 0.06 : 0, t, 0.08);
      // v3: pitch rises continuously with speed on a curve (48 Hz at a
      // standstill to ~350 Hz flat out), so the engine tells you how fast
      // you are going before the HUD does.
      api.engineOsc.frequency.setTargetAtTime(48 + Math.pow(speed01, 1.4) * 300, t, 0.06);
    },
    blip(freq, dur, type, vol) {
      if (!api.ctx) return;
      const t = api.ctx.currentTime;
      const osc = api.ctx.createOscillator();
      osc.type = type || 'square';
      osc.frequency.value = freq;
      const g = api.ctx.createGain();
      g.gain.setValueAtTime(vol || 0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(g);
      g.connect(api.master);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    },
    noise(dur, freq, vol) {
      if (!api.ctx || !api.noiseBuf) return;
      const t = api.ctx.currentTime;
      const src = api.ctx.createBufferSource();
      src.buffer = api.noiseBuf;
      src.loop = true;
      const filter = api.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = freq;
      const g = api.ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(filter);
      filter.connect(g);
      g.connect(api.master);
      src.start(t);
      src.stop(t + dur + 0.02);
    },
    count(final) {
      api.blip(final ? 880 : 440, final ? 0.5 : 0.18, 'square', 0.14);
    },
    lap() {
      api.blip(660, 0.12, 'sine', 0.14);
      setTimeout(() => api.blip(990, 0.18, 'sine', 0.14), 110);
    },
    driftStart() {
      api.noise(0.35, 1400, 0.1);
    },
    scrape() {
      api.noise(0.18, 700, 0.16);
    },
    boost() {
      api.blip(520, 0.1, 'triangle', 0.12);
      setTimeout(() => api.blip(780, 0.14, 'triangle', 0.12), 90);
    },
    finish() {
      [523, 659, 784, 1047].forEach((f, i) => {
        setTimeout(() => api.blip(f, 0.35, 'triangle', 0.15), i * 130);
      });
    },
  };
  return api;
}

// Headless / Node stub: same method names, no sound.
export function createNullAudio() {
  const noop = () => {};
  return {
    muted: false,
    setMuted: noop,
    ensure: noop,
    engine: noop,
    count: noop,
    lap: noop,
    driftStart: noop,
    scrape: noop,
    boost: noop,
    finish: noop,
  };
}
