export const sigmoid = x => 1 / (1 + Math.exp(-x));
const bounded = value => Math.max(-6, Math.min(6, value ?? 0));
export const predict = (model, row) => sigmoid(model.weights.reduce((sum, w, i) => sum + w * bounded(row[i]), model.bias));

export function train(samples, steps = 300, lambda = 0.08) {
  if (![0, 1].every(label => samples.some(sample => sample.label === label))) throw new Error('两种标签都需要有效样本。');
  const start = performance.now();
  const n = samples.length;
  const size = samples[0].row.length;
  const packed = Float64Array.from(samples.flatMap(sample => sample.row.map(bounded)));
  const weights = Array(size).fill(0);
  const gradient = Array(size).fill(0);
  const scale = 0.16 / n;
  let bias = 0;
  for (let step = 0; step < steps; step++) {
    gradient.fill(0);
    let intercept = 0;
    for (let i = 0; i < n; i++) {
      const offset = i * size;
      let logit = bias;
      for (let j = 0; j < size; j++) logit += weights[j] * packed[offset + j];
      const error = sigmoid(logit) - samples[i].label;
      intercept += error;
      for (let j = 0; j < size; j++) gradient[j] += error * packed[offset + j];
    }
    for (let j = 0; j < size; j++) weights[j] -= scale * gradient[j] + 0.16 * lambda * weights[j];
    bias -= scale * intercept;
  }
  const model = {weights, bias};
  return {...model, accuracy: samples.filter(({row, label}) => Number(predict(model, row) >= 0.5) === label).length / n,
    elapsed: performance.now() - start, count: n};
}

export function contributions(z) {
  return z.map((value, i) => value === null ? null : [0, 4, 7].includes(i) ? Math.abs(value) : Math.max(0, value));
}

export class Fusion {
  lastVisual = -Infinity;
  lastAudio = -Infinity;
  score = null;
  time = null;

  update(t, z) {
    const values = contributions(z);
    const channel = (part, weights) => {
      let sum = 0;
      let mass = 0;
      part.forEach((value, i) => {
        if (value === null) return;
        sum += Math.min(1, Math.max(0, value - 0.7) / 2.5) * weights[i];
        mass += weights[i];
      });
      return mass ? 100 * sum / mass : null;
    };
    const visual = channel(values.slice(0, 5), [1, 2, 1, 1, 1]);
    const audio = channel(values.slice(5), [1.3, 1.5, 1]);
    if (visual >= 34) this.lastVisual = t;
    if (audio >= 34) this.lastAudio = t;
    const sync = visual !== null && audio !== null && t - Math.min(this.lastAudio, this.lastVisual) <= 2000;
    if (visual === null && audio === null) {
      this.score = this.time = null;
      return {visual, audio, stress: null, sync: false};
    }
    const target = Math.min(100, 8 + 0.43 * ((visual ?? 0) + (audio ?? 0)) + (sync ? 23 : 0));
    const alpha = this.time === null ? 1 : 1 - Math.exp(-(t - this.time) / 420);
    this.score = this.score === null ? target : this.score + alpha * (target - this.score);
    this.time = t;
    return {visual, audio, stress: this.score, sync};
  }
}
