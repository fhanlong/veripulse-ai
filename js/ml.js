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
