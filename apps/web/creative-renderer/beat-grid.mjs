/** Offline tempo/phase tracking: spectral novelty, autocorrelation, then local onset refinement.
 * Reject weak periodicity instead of inventing a tempo for spoken-only material.
 */
function spectrum(samples, offset, n) {
  const re = new Float64Array(n),
    im = new Float64Array(n);
  for (let i = 0; i < n; i++)
    re[i] = (samples[offset + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let len = 2; len <= n; len *= 2) {
    for (let i = 0; i < n; i += len)
      for (let j = 0; j < len / 2; j++) {
        const a = (-2 * Math.PI * j) / len,
          k = i + j,
          l = k + len / 2;
        const r = re[l] * Math.cos(a) - im[l] * Math.sin(a),
          m = re[l] * Math.sin(a) + im[l] * Math.cos(a);
        re[l] = re[k] - r;
        im[l] = im[k] - m;
        re[k] += r;
        im[k] += m;
      }
  }
  return Array.from({ length: n / 2 }, (_, i) => Math.log1p(Math.hypot(re[i], im[i])));
}
export function trackBeats(pcm, durationFrames, sampleRate = 16000) {
  const hop = 160,
    n = 512;
  const samples = Float32Array.from(
    { length: Math.floor(pcm.length / 2) },
    (_, i) => pcm.readInt16LE(i * 2) / 32768,
  );
  let prev = new Array(n / 2).fill(0);
  const flux = [];
  for (let off = 0; off + n <= samples.length; off += hop) {
    const next = spectrum(samples, off, n);
    let sum = 0;
    for (let i = 2; i < next.length; i++) sum += Math.max(0, next[i] - prev[i]) * (i < 12 ? 2 : 1);
    flux.push(sum);
    prev = next;
  }
  const hz = sampleRate / hop;
  if (flux.length < 3 * hz) return { beats: [], bpm: null, confidence: 0 };
  const onset = flux.map((v, i) => {
    const a = flux.slice(Math.max(0, i - 15), Math.min(flux.length, i + 16));
    return Math.max(0, v - a.reduce((x, y) => x + y, 0) / a.length);
  });
  const power = onset.reduce((a, b) => a + b * b, 0);
  if (power < 1e-6) return { beats: [], bpm: null, confidence: 0 };
  const min = Math.round((hz * 60) / 190),
    max = Math.round((hz * 60) / 65);
  let lag = 0,
    best = 0,
    confidence = 0;
  for (let l = min; l <= max; l++) {
    let xy = 0,
      a = 0,
      b = 0;
    for (let i = l; i < onset.length; i++) {
      xy += onset[i] * onset[i - l];
      a += onset[i] ** 2;
      b += onset[i - l] ** 2;
    }
    const score = xy / Math.sqrt(a * b || 1);
    const weighted = score * (0.85 + 0.15 * Math.exp(-Math.abs((60 * hz) / l - 120) / 45));
    if (weighted > best) {
      best = weighted;
      lag = l;
      confidence = score;
    }
  }
  if (confidence < 0.18) return { beats: [], bpm: null, confidence };
  let phase = 0,
    phaseScore = -1;
  for (let p = 0; p < lag; p++) {
    let score = 0;
    for (let i = p; i < onset.length; i += lag) score += Math.max(...onset.slice(Math.max(0, i - 2), i + 3));
    if (score > phaseScore) {
      phaseScore = score;
      phase = p;
    }
  }
  const beats = [];
  for (let at = phase; at < onset.length; at += lag) {
    let peak = at;
    for (let i = Math.max(0, at - 5); i < Math.min(onset.length, at + 6); i++)
      if (onset[i] > onset[peak]) peak = i;
    const frame = Math.round(((peak * hop + n / 2) / sampleRate) * 30);
    if (frame >= 0 && frame < durationFrames && frame > (beats.at(-1) ?? -1)) beats.push(frame);
  }
  return { beats: beats.slice(0, 1200), bpm: Math.round((60 * hz) / lag), confidence };
}
