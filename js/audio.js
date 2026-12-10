export function estimatePitch(data, rate) {
  const min = Math.ceil(rate / 400), max = Math.floor(rate / 75);
  const scores = new Float32Array(max + 1);
  let best = 0;
  for (let lag = min; lag <= max; lag++) {
    let cross = 0, a = 0, b = 0;
    for (let i = 0; i < data.length - max; i += 2) {
      const x = data[i], y = data[i + lag];
      cross += x * y; a += x * x; b += y * y;
    }
    scores[lag] = cross / (Math.sqrt(a * b) || 1);
    best = Math.max(best, scores[lag]);
  }
  if (best < 0.64) return null;
  for (let lag = min; lag <= max; lag++) {
    if (scores[lag] >= Math.max(0.64, best * 0.9) && scores[lag] >= (scores[lag - 1] ?? 0) && scores[lag] >= (scores[lag + 1] ?? 0)) return rate / lag;
  }
  return null;
}

export function createAudio(context, stream) {
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  source.connect(analyser);
  const data = new Float32Array(analyser.fftSize);
  const spectrum = new Uint8Array(analyser.frequencyBinCount);
  let noise = 0.003;
  return {
    read() {
      analyser.getFloatTimeDomainData(data);
      analyser.getByteFrequencyData(spectrum);
      const dc = data.reduce((sum, value) => sum + value, 0) / data.length;
      let power = 0;
      for (let i = 0; i < data.length; i++) { data[i] -= dc; power += data[i] ** 2; }
      const rms = Math.sqrt(power / data.length);
      const bin = context.sampleRate / analyser.fftSize;
      let voiceBand = 0, total = 0;
      spectrum.forEach((value, i) => {
        const energy = value * value;
        total += energy;
        if (i * bin >= 75 && i * bin <= 4000) voiceBand += energy;
      });
      const speaking = rms > Math.max(0.008, noise * 2.9) && voiceBand > total * 0.42;
      if (!speaking) noise += (Math.min(rms, 0.05) - noise) * 0.045;
      return {speaking, rms, f0: speaking ? estimatePitch(data, context.sampleRate) : null};
    },
    close() { source.disconnect(); analyser.disconnect(); }
  };
}
