import {shapeKeys} from './vision.js';

export class Demo {
  scenario = 0;
  start = 0;
  silenceUntil = 0;

  set(scenario, t) { this.scenario = scenario; this.start = t; }
  mark(t) { this.start = t; this.silenceUntil = t + [550, 2150, 1400][this.scenario]; }

  sample(t) {
    const s = Math.max(0, (t - this.start) / 1000);
    const level = this.scenario;
    const active = level > 0;
    const cycle = s % (active ? 4.4 : 3.8);
    const speaking = t >= this.silenceUntil && (active ? cycle > 1.15 && cycle < 3.8 && !(cycle > 2.0 && cycle < 2.58) : cycle < 3.05);
    const blink = active ? (cycle > 3.6 && (s % 0.32) < 0.12) : (s % 2.45) < 0.13;
    const pulse = active ? Math.pow(Math.max(0, Math.sin(s * 12)), 10) : 0;
    const shape = Object.fromEntries(shapeKeys.map(key => [key, 0.021 + 0.012 * Math.sin(s * 2 + key.length)]));
    Object.assign(shape, {
      eyeBlinkLeft: blink ? 0.87 : 0.025, eyeBlinkRight: blink ? 0.83 : 0.025,
      eyeLookOutLeft: active ? 0.48 + 0.24 * Math.sin(s * 4) : 0.052 + 0.031 * Math.sin(s),
      eyeLookInRight: active ? 0.46 + 0.21 * Math.sin(s * 4) : 0.045,
      browInnerUp: active ? 0.08 + 0.46 * pulse : 0.034,
      browDownRight: level === 2 ? 0.54 * pulse : 0.12 * pulse,
      mouthPressLeft: active ? 0.44 + 0.37 * pulse : 0.045,
      mouthPressRight: active ? 0.39 : 0.052,
      mouthSmileLeft: level === 2 ? 0.38 + 0.4 * pulse : 0.042,
      mouthFrownRight: level === 1 ? 0.36 * pulse : 0.037,
      jawOpen: speaking ? 0.21 + 0.13 * Math.sin(s * 18) : 0.014
    });
    const pose = active
      ? [level === 2 ? 8 + 0.3 * Math.sin(s) : 15 * Math.sin(s * 3), 0.8 * Math.cos(s), 1.7 * Math.sin(s)]
      : [2.7 * Math.sin(s * 2.3), 2 * Math.cos(s * 1.8), 1.8 * Math.sin(s * 1.7)];
    const rms = speaking ? (active ? Math.max(0.013, 0.135 - cycle * 0.031) : 0.068 + 0.015 * Math.sin(s * 5)) : 0.003;
    const f0 = speaking ? (active ? 202 + 23 * Math.sin(s * 24) + 19 * pulse : 135 + 6 * Math.sin(s * 4)) : null;
    return {vision: {shape, pose}, audio: {speaking, rms, f0}};
  }
}

export function drawAvatar(canvas, t, {shape, pose}) {
  const c = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  c.clearRect(0, 0, w, h);
  c.save();
  c.translate(w / 2, h * 0.49);
  const scale = Math.min(w / 430, h / 320);
  c.scale(scale, scale);
  const point = (x, y) => [x + pose[0] * (0.36 + (1 - Math.abs(x) / 107) * 0.42), y];
  const rows = [[-115,33],[-101,62],[-79,80],[-52,94],[-22,95],[8,91],[37,82],[63,69],[90,51],[112,22],[117,0]];
  const mesh = rows.map(([y,r], i) => Array.from({length: 13}, (_, j) => {
    const angle = (j / 12 - 0.5) * Math.PI;
    return point(Math.sin(angle) * r, y + Math.cos(angle) * (i - 5) * 2);
  }));
  const line = (points, color, close = false) => {
    c.beginPath(); points.forEach(([x,y], i) => i ? c.lineTo(x,y) : c.moveTo(x,y));
    if (close) c.closePath();
    c.strokeStyle = color; c.stroke();
  };
  c.lineWidth = 0.8;
  mesh.forEach((row, i) => {
    line(row, '#247c70');
    row.forEach((p,j) => {
      if (i) line([mesh[i-1][j], p, mesh[i-1][Math.min(j+1,12)]], '#1d514c');
      c.fillStyle = j % 3 === 0 ? '#81fbd3' : '#397d76';
      c.fillRect(p[0] - 1, p[1] - 1, 2, 2);
    });
  });
  c.lineWidth = 1.4;
  line([...mesh.map(row => row[0]), ...mesh.map(row => row[12]).reverse()], '#70f5ca', true);
  for (const side of [-1,1]) {
    const x = 39 * side, y = -36;
    const open = 9 * (1 - shape.eyeBlinkLeft) + 1;
    line([[x-23,y],[x-10,y-open],[x+9,y-open],[x+23,y],[x+8,y+open*0.7],[x-10,y+open*0.7]].map(p => point(...p)), '#7af6cf', true);
    line([[x-25,y-17],[x-9,y-24],[x+10,y-23],[x+23,y-17]].map(p => point(...p)), '#4ab89f');
    const iris = point(x + 14 * shape.eyeLookOutLeft, y);
    c.beginPath(); c.arc(...iris, 3.7, 0, 2 * Math.PI); c.fillStyle = '#a9ffe0'; c.fill();
  }
  line([[0,-31],[-13,24],[0,29],[14,24]].map(p => point(...p)), '#62bca7');
  const jaw = shape.jawOpen * 38;
  line([[-30,62],[-12,55],[0,57],[12,55],[30,62],[10,65+jaw],[-10,65+jaw]].map(p => point(...p)), '#75efd0', true);
  c.restore();
  c.fillStyle = '#8effd71c';
  c.fillRect(w * 0.16, ((t * 0.038) % h), w * 0.68, 2);
}
