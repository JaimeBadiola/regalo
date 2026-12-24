// Synthesised sea sounds. The audio context starts from a tap, as phones require.
export function createSound() {
  let ctx, master, water, rush, wash, muted = false;

  function noiseLoop(filterType, frequency, q) {
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    source.buffer = noise; source.loop = true;
    filter.type = filterType; filter.frequency.value = frequency; filter.Q.value = q;
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(master);
    source.start(0, Math.random() * 2);
    return { filter, gain };
  }
  let noise;

  return {
    start() {
      if (ctx) return ctx.resume();
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      master = ctx.createGain(); master.gain.value = muted ? 0 : 0.5;
      water = ctx.createBiquadFilter(); water.type = 'lowpass'; water.frequency.value = 20000;
      master.connect(water).connect(ctx.destination);
      wash = noiseLoop('lowpass', 420, 0.3);
      rush = noiseLoop('bandpass', 1500, 0.6);
    },
    // sea: 0..1 loudness of the wave.  carve: 0..1 loudness of the rail cutting the water.
    update(time, sea, carve) {
      if (!ctx) return;
      const swell = 0.75 + 0.25 * Math.sin(time * 0.7);
      wash.gain.gain.setTargetAtTime(0.12 + 0.75 * sea * swell, ctx.currentTime, 0.2);
      wash.filter.frequency.setTargetAtTime(380 + 420 * sea, ctx.currentTime, 0.3);
      rush.gain.gain.setTargetAtTime(0.16 * carve, ctx.currentTime, 0.06);
    },
    // Under water only the low rumble gets through.
    muffle(under) { if (ctx) water.frequency.setTargetAtTime(under ? 260 : 20000, ctx.currentTime, 0.05); },
    splash(strength) {
      if (!ctx) return;
      const { filter, gain } = noiseLoop('lowpass', 2600, 0.4), t = ctx.currentTime;
      gain.gain.setValueAtTime(0.7 * strength, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
      filter.frequency.exponentialRampToValueAtTime(300, t + 0.9);
      setTimeout(() => gain.disconnect(), 1000);
    },
    cheer() {
      if (!ctx) return;
      [523, 659, 784].forEach((frequency, i) => {
        const osc = ctx.createOscillator(), gain = ctx.createGain(), t = ctx.currentTime + i * 0.07;
        osc.type = 'triangle'; osc.frequency.value = frequency;
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.16, t + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
        osc.connect(gain).connect(master); osc.start(t); osc.stop(t + 0.45);
      });
    },
    setActive(active) { if (ctx) active ? ctx.resume() : ctx.suspend(); },
    toggleMute() {
      muted = !muted;
      if (ctx) master.gain.setTargetAtTime(muted ? 0 : 0.5, ctx.currentTime, 0.05);
      return muted;
    },
  };
}
