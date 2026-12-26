// Clear Take: voice clean-up that runs entirely in the browser, with no libraries.
// Everything here works on mono Float32Array samples at 48 kHz.
(function (root) {
  'use strict';

  const SR = 48000;
  const FFT_SIZE = 2048;
  const HOP = FFT_SIZE / 4;

  // floor: the most any frequency is turned down. over: how far the noise estimate is raised.
  const STRENGTH = {
    off: null,
    light: { floor: 0.32, over: 1.2 },
    normal: { floor: 0.13, over: 1.7 },
    strong: { floor: 0.05, over: 2.5 },
  };

  function rms(d, a = 0, b = d.length) {
    let s = 0;
    for (let i = a; i < b; i++) s += d[i] * d[i];
    return Math.sqrt(s / Math.max(1, b - a));
  }

  // In-place radix-2 FFT. The inverse is not scaled; the caller divides by the size.
  const cosT = new Float64Array(FFT_SIZE / 2);
  const sinT = new Float64Array(FFT_SIZE / 2);
  for (let i = 0; i < FFT_SIZE / 2; i++) {
    cosT[i] = Math.cos((2 * Math.PI * i) / FFT_SIZE);
    sinT[i] = Math.sin((2 * Math.PI * i) / FFT_SIZE);
  }
  function fft(re, im, inverse) {
    const n = FFT_SIZE;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; k++) {
          const wr = cosT[k * step], wi = inverse ? sinT[k * step] : -sinT[k * step];
          const a = i + k, b = a + half;
          const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }

  // Learns the background noise from the quietest moments, then turns each
  // frequency down according to how much of it is noise (a Wiener filter with
  // decision-directed smoothing, which avoids the watery "musical noise" sound).
  function denoise(input, strength = 'normal') {
    const opt = STRENGTH[strength];
    if (!opt || input.length < FFT_SIZE) return Float32Array.from(input);

    const N = FFT_SIZE, bins = N / 2 + 1;
    const x = new Float32Array(input.length + 2 * N);
    x.set(input, N);
    const frames = Math.floor((x.length - N) / HOP) + 1;
    const win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    const re = new Float64Array(N), im = new Float64Array(N);
    const load = f => {
      for (let i = 0; i < N; i++) { re[i] = x[f * HOP + i] * win[i]; im[i] = 0; }
      fft(re, im, false);
    };

    // Only frames fully inside the recording count, and digital silence is ignored.
    const quiet = [];
    for (let f = 0; f < frames; f++) {
      const a = f * HOP;
      if (a < N || a + N > N + input.length) continue;
      const e = rms(x, a, a + N);
      if (e > 1e-5) quiet.push([e, f]);
    }
    if (!quiet.length) return Float32Array.from(input);
    quiet.sort((p, q) => p[0] - q[0]);
    const used = quiet.slice(0, Math.max(4, Math.floor(quiet.length * 0.1)));
    const noise = new Float64Array(bins);
    for (const [, f] of used) {
      load(f);
      for (let k = 0; k < bins; k++) noise[k] += (re[k] * re[k] + im[k] * im[k]) / used.length;
    }
    for (let k = 0; k < bins; k++) noise[k] = noise[k] * opt.over + 1e-12;

    const out = new Float32Array(x.length);
    const prev = new Float64Array(bins);
    for (let f = 0; f < frames; f++) {
      load(f);
      for (let k = 0; k < bins; k++) {
        const post = (re[k] * re[k] + im[k] * im[k]) / noise[k];
        const prior = 0.96 * prev[k] + 0.04 * Math.max(post - 1, 0);
        const wiener = prior / (1 + prior);
        prev[k] = wiener * wiener * post;
        const g = Math.max(opt.floor, wiener);
        re[k] *= g; im[k] *= g;
        if (k > 0 && k < N / 2) { re[N - k] *= g; im[N - k] *= g; }
      }
      fft(re, im, true);
      // sqrt-Hann twice at 75% overlap adds up to 2
      for (let i = 0; i < N; i++) out[f * HOP + i] += (re[i] / N) * win[i] / 2;
    }
    return out.slice(N, N + input.length);
  }

  // Finds the spoken parts, cuts silence at both ends and, if asked, shortens long pauses.
  function tidy(d, { shortenPauses = true, maxPause = 0.35 } = {}) {
    const w = SR / 100, env = [];
    for (let i = 0; i + w <= d.length; i += w) env.push(rms(d, i, i + w));
    const sorted = [...env].sort((a, b) => a - b);
    const at = q => sorted[Math.floor((sorted.length - 1) * q)] || 0;
    const threshold = Math.max(0.0005, Math.min(at(0.05) * 2.5, at(0.95) * 0.3), at(0.95) * 0.04);

    const seg = [];
    env.forEach((v, i) => {
      if (v < threshold) return;
      const last = seg[seg.length - 1];
      if (last && i - last[1] <= 9) last[1] = i + 1; else seg.push([i, i + 1]);
    });
    if (!seg.length) return Float32Array.from(d);

    const keep = maxPause * SR, ranges = [];
    let from = seg[0][0] * w - SR * 0.08;
    for (let k = 1; k < seg.length; k++) {
      const end = seg[k - 1][1] * w, next = seg[k][0] * w;
      if (shortenPauses && next - end > keep) {
        ranges.push([from, end + keep / 2]);
        from = next - keep / 2;
      }
    }
    ranges.push([from, seg[seg.length - 1][1] * w + SR * 0.2]);

    const cuts = ranges.map(([a, b]) => [Math.max(0, Math.round(a)), Math.min(d.length, Math.round(b))]);
    const out = new Float32Array(cuts.reduce((n, [a, b]) => n + b - a, 0));
    const fade = SR * 0.006;
    let o = 0;
    for (const [a, b] of cuts) {
      for (let i = a; i < b; i++) out[o++] = d[i] * Math.min(1, (i - a) / fade, (b - i) / fade);
    }
    return out;
  }

  // Removes rumble, adds a little clarity and evens out loud and quiet words.
  async function polish(d) {
    const ctx = new OfflineAudioContext(1, d.length, SR);
    const buffer = ctx.createBuffer(1, d.length, SR);
    buffer.copyToChannel(d, 0);
    const src = new AudioBufferSourceNode(ctx, { buffer });
    const eq = (type, frequency, gain = 0) => new BiquadFilterNode(ctx, { type, frequency, gain, Q: 0.8 });
    const comp = new DynamicsCompressorNode(ctx, { threshold: -24, knee: 12, ratio: 2.5, attack: 0.006, release: 0.16 });
    [src, eq('highpass', 85), eq('peaking', 280, -2), eq('peaking', 3400, 2.5), comp, ctx.destination]
      .reduce((a, b) => a.connect(b));
    src.start();
    return (await ctx.startRendering()).getChannelData(0);
  }

  // Brings speech to a steady level, with a soft limit so it never clips.
  function level(d, target = 0.12) {
    const w = SR / 100, env = [];
    for (let i = 0; i + w <= d.length; i += w) env.push(rms(d, i, i + w));
    const top = env.reduce((m, v) => Math.max(m, v), 0);
    if (top < 1e-5) return Float32Array.from(d);
    const loud = env.filter(v => v > top * 0.1);
    const speech = Math.sqrt(loud.reduce((s, v) => s + v * v, 0) / loud.length);
    const gain = Math.min(target / speech, 30);
    return d.map(v => {
      const y = v * gain, a = Math.abs(y);
      return a < 0.7 ? y : Math.sign(y) * (0.7 + 0.25 * Math.tanh((a - 0.7) / 0.25));
    });
  }

  async function clean(input, { strength = 'normal', shortenPauses = true } = {}) {
    return level(await polish(tidy(denoise(input, strength), { shortenPauses })));
  }

  // Any audio file or recording the browser can read -> mono samples at 48 kHz
  async function decode(blob) {
    const a = await new OfflineAudioContext(1, 1, SR).decodeAudioData(await blob.arrayBuffer());
    const d = new Float32Array(a.length);
    for (let c = 0; c < a.numberOfChannels; c++) {
      const ch = a.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] += ch[i] / a.numberOfChannels;
    }
    return d;
  }

  // 16-bit mono WAV
  function toWav(d) {
    const v = new DataView(new ArrayBuffer(44 + d.length * 2));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + d.length * 2, true); str(8, 'WAVEfmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, d.length * 2, true);
    for (let i = 0; i < d.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true);
    return new Blob([v], { type: 'audio/wav' });
  }

  root.ClearTake = { SR, rms, denoise, tidy, polish, level, clean, decode, toWav };
})(window);
