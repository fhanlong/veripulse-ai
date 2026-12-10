export const keys = ['blinkAbnormal','microExprVelocity','lipTensionAsymmetry','gazeAversion','headRigidity','vocalHesitation','pitchStress','energyDrop'];
export const labels = ['眨眼频率','表情变化','唇部紧张','视线偏移','头部活动','语流犹豫','基频波动','语音能量衰减'];
const floors = [0.23, 0.09, 0.045, 0.055, 3, 0.12, 9, 0.09];
const mean = (xs) => xs.reduce((sum, x) => sum + x, 0) / Math.max(1, xs.length);
const sd = (xs, m = mean(xs)) => Math.sqrt(mean(xs.map(x => (x - m) ** 2)));

export function calibrate(rows) {
  return keys.map((key, i) => {
    const values = rows.map(row => row[i]).filter(Number.isFinite);
    if (values.length < 12) return {key, mean: null, sigma: null, count: values.length};
    const mu = mean(values);
    return {key, mean: mu, sigma: Math.max(floors[i], sd(values, mu)), count: values.length};
  });
}

export function normalize(row, baseline) {
  return baseline.map(({mean, sigma}, i) => Number.isFinite(row[i]) && sigma ? (row[i] - mean) / sigma : null);
}

export class Features {
  visual = [];
  audio = [];
  question = null;

  mark(t) {
    this.question = {t, latency: null, armed: !this.audio.at(-1)?.speaking};
    return this.question;
  }

  addVision(t, sample) {
    const previous = this.visual.at(-1);
    const {shape, pose} = sample;
    const gap = previous ? (t - previous.t) / 1000 : 0;
    const paired = gap >= 0.01 && gap <= 0.5;
    const closed = (shape.eyeBlinkLeft + shape.eyeBlinkRight) / 2 > 0.45;
    const gaze = ['Left','Right'].map(side => [
      shape['eyeLookOut' + side] - shape['eyeLookIn' + side],
      shape['eyeLookUp' + side] - shape['eyeLookDown' + side]
    ]);
    this.visual.push({
      t, shape, pose, closed,
      blink: paired && closed && !previous.closed ? 1 : 0,
      velocity: paired ? Math.sqrt(mean(Object.keys(shape).map(key => (shape[key] - previous.shape[key]) ** 2))) / gap : 0,
      motion: paired ? Math.hypot(...pose.map((angle, i) => ((angle - previous.pose[i] + 540) % 360) - 180)) / gap : 0,
      lip: (shape.mouthPressLeft + shape.mouthPressRight) / 2 +
        Math.abs(shape.mouthSmileLeft - shape.mouthSmileRight) + Math.abs(shape.mouthFrownLeft - shape.mouthFrownRight),
      gaze: mean(gaze.map(axes => Math.hypot(...axes)))
    });
  }

  addAudio(t, sample) {
    const q = this.question;
    const last = this.audio.at(-1);
    const dt = last ? Math.min(100, t - last.t) : 0;
    this.audio.push({t, dt, ...sample});
    if (q && q.latency === null && t >= q.t) {
      if (!sample.speaking) q.armed = true;
      if (sample.speaking && q.armed) q.latency = t - q.t;
    }
  }

  read(t) {
    this.visual = this.visual.filter(row => t - row.t <= 5000);
    this.audio = this.audio.filter(row => t - row.t <= 5000);
    const v = this.visual;
    const a = this.audio;
    const short = v.filter(row => t - row.t <= 1500);
    const lip = short.map(row => row.lip);
    const gaze = short.map(row => row.gaze);
    const phaseStart = this.question?.t ?? -Infinity;
    const firstSpeech = a.find(row => row.t >= phaseStart && row.speaking);
    const lastSpeech = a.findLast(row => row.t >= phaseStart && row.speaking);
    const gap = a.filter(row => row.t >= firstSpeech?.t && row.t <= lastSpeech?.t);
    const pause = gap.reduce((sum, row) => sum + (row.speaking ? 0 : row.dt), 0);
    const response = this.question && t - phaseStart < 6500
      ? Math.min(4000, this.question.latency ?? t - phaseStart) / 4000 : 0;
    const pitch = a.filter(row => row.speaking && row.f0 && t - row.t <= 1500).map(row => row.f0);
    const jitter = pitch.slice(1).map((hz, i) => Math.abs(hz - pitch[i]));
    const energy = a.filter(row => row.speaking).map(row => row.rms);
    const edge = Math.max(1, Math.ceil(energy.length / 3));
    const tailDrop = 1 - mean(energy.slice(-edge)) / Math.max(0.001, mean(energy.slice(0, edge)));
    let blinkRate = v.reduce((sum, row) => sum + row.blink, 0) / 5;
    if (this.question && t - phaseStart < 5000) {
      const onset = this.question.latency === null ? Infinity : phaseStart + this.question.latency;
      const thinking = v.filter(row => row.t >= phaseStart && row.t < onset);
      if (thinking.length && t < onset) blinkRate = thinking.reduce((sum, row) => sum + row.blink, 0) / Math.max(1, (t - phaseStart) / 1000);
      const after = lastSpeech && t - lastSpeech.t > 250 ? v.filter(row => row.t > lastSpeech.t) : [];
      if (after.length) blinkRate = Math.max(blinkRate, after.reduce((sum, row) => sum + row.blink, 0) / Math.max(1, (t - lastSpeech.t) / 1000));
    }
    return [
      ...(short.length > 2 && t - v.at(-1).t <= 400 ? [
        blinkRate, Math.max(mean(short.map(row => row.velocity)), 0.55 * Math.max(...short.filter(row => t - row.t <= 500).map(row => row.velocity))),
        mean(lip), mean(gaze) + sd(gaze), mean(short.map(row => row.motion))
      ] : Array(5).fill(null)),
      ...(a.length > 2 && t - a.at(-1).t <= 250 ? [
        pause / Math.max(600, (lastSpeech?.t ?? 0) - (firstSpeech?.t ?? 0)) + response,
        pitch.length > 2 ? mean(pitch) + 1.6 * mean(jitter) : null,
        energy.length > 4 ? tailDrop : null
      ] : Array(3).fill(null))
    ];
  }
}
