// Tiny synthesized UI sounds (no audio assets needed). Soft sine blips, ~ -24 dBFS.
let ctx: AudioContext | null = null;

function ac() {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function blip(freqs: number[], dur = 0.07, gap = 0.05, vol = 0.06) {
  const c = ac();
  let t = c.currentTime + 0.01;
  for (const f of freqs) {
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(c.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
    t += gap;
  }
}

export function playSound(name: 'start' | 'stop' | 'cancel' | 'error') {
  try {
    switch (name) {
      case 'start':
        return blip([660, 880]);
      case 'stop':
        return blip([880, 660]);
      case 'cancel':
        return blip([440], 0.09);
      case 'error':
        return blip([330, 247], 0.12, 0.09, 0.05);
    }
  } catch {
    /* audio unavailable */
  }
}
