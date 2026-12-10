import {labels} from './features.js';

export const $ = id => document.getElementById(id);
export const elapsed = ms => (ms / 1000).toFixed(1) + ' 秒';
const signed = value => value === null ? '—' : (value >= 0 ? '+' : '') + value.toFixed(2);
const palette = ['#64f2c1','#65b8fa','#f6bd6a','#af9cf9'];

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function bar(label) {
  const row = element('div');
  const heading = element('div', undefined, 'feature-label');
  const value = element('output', '—');
  heading.append(element('span', label), value);
  const track = element('div', undefined, 'track');
  const fill = element('div', undefined, 'fill');
  track.append(fill);
  row.append(heading, track);
  return {row, value, fill};
}

function updateBar(item, value, max, suffix) {
  const size = Math.abs(value ?? 0);
  item.value.textContent = value === null ? '—' : signed(value) + suffix;
  item.fill.style.width = Math.min(100, 100 * size / max) + '%';
  item.fill.style.background = size / max >= 0.5 ? 'var(--red)' : size / max >= 0.25 ? 'var(--amber)' : 'var(--green)';
}

export function drawChart(canvas, t, rows, marks) {
  const scale = Math.min(2, devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  }
  const c = canvas.getContext('2d');
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, w, h);
  const x = time => 32 + (w - 47) * (time - t + 20000) / 20000;
  const y = value => h - 23 - value * (h - 37) / 100;
  c.font = '11px monospace';
  c.fillStyle = '#98abb8';
  c.strokeStyle = '#233747';
  for (const v of [0,25,50,75,100]) {
    c.beginPath(); c.moveTo(32,y(v)); c.lineTo(w-15,y(v)); c.stroke();
    c.fillText(String(v),5,y(v)+4);
  }
  for (let s = -20; s <= 0; s += 5) {
    const left = x(t + s * 1000);
    c.beginPath(); c.moveTo(left,y(100)); c.lineTo(left,y(0)); c.stroke();
    c.fillText(s + 's',left - 10,h-6);
  }
  c.save();
  c.beginPath(); c.rect(32, y(100)-3, w-47, y(0)-y(100)+6); c.clip();
  c.strokeStyle = palette[3]; c.setLineDash([4,5]);
  for (const mark of marks) {
    if (t - mark.t > 20000) continue;
    c.beginPath(); c.moveTo(x(mark.t),y(100)); c.lineTo(x(mark.t),y(0)); c.stroke();
  }
  c.setLineDash([]);
  for (const [key,index] of [['audio',2],['visual',1],['stress',0]]) {
    c.beginPath(); c.strokeStyle = palette[index]; c.lineWidth = index ? 1.45 : 2.6;
    let previous = null;
    for (const row of rows) {
      const value = row[key];
      if (value === null) { previous = null; continue; }
      const coordinate = [x(row.t),y(value)];
      if (previous === null || row.t - previous > 400) c.moveTo(...coordinate);
      else c.lineTo(...coordinate);
      previous = row.t;
    }
    c.stroke();
  }
  c.restore();
}

export function createUI() {
  const bars = labels.map(label => bar(label));
  $('features').append(...bars.map(item => item.row));
  const dashboard = document.querySelector('.dashboard');
  const buttons = Array.from($('views').querySelectorAll('button'));
  function view(name) {
    dashboard.dataset.view = name;
    buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === name)));
  }
  buttons.forEach(button => button.onclick = () => view(button.dataset.view));
  $('evidenceButton').onclick = () => $('evidenceDialog').showModal();
  $('reportButton').onclick = () => $('reportDialog').showModal();
  return {
    view,
    features(z) { bars.forEach((item,i) => updateBar(item,z[i],6,' σ')); },
    events(events) {
      $('eventCount').textContent = events.length;
      $('gallery').replaceChildren();
      if (!events.length) $('gallery').append(element('p','暂无抓拍。综合压力超过 70 并持续至少 0.6 秒时自动记录。','empty'));
      for (const event of events.toReversed()) {
        const card = element('article',undefined,'event');
        if (event.image) {
          const image = element('img');
          image.alt = '压力峰值时的面部画面';
          image.src = event.image;
          card.append(image);
        }
        const body = element('div');
        body.append(element('strong', elapsed(event.time) + ' · 指数 ' + event.score.toFixed(0)),
          element('p',event.question),element('p',event.reasons.join(' · ')));
        card.append(body); $('gallery').append(card);
      }
    }
  };
}

export function capture() {
  const source = $('video');
  if (source.readyState < 2) return null;
  const image = document.createElement('canvas');
  image.width = 320; image.height = 210;
  const c = image.getContext('2d');
  c.fillStyle = '#102328'; c.fillRect(0,0,320,210);
  const w = source.videoWidth || source.width;
  const h = source.videoHeight || source.height;
  if (!w || !h) return null;
  const factor = Math.min(320/w,210/h), x = (320-w*factor)/2, y = (210-h*factor)/2;
  c.translate(320,0); c.scale(-1,1);
  c.drawImage(source,x,y,w*factor,h*factor);
  if ($('mesh').width === w) c.drawImage($('mesh'),x,y,w*factor,h*factor);
  return image.toDataURL('image/jpeg',0.74);
}

const safeMarkdown = value => String(value).replace(/[\r\n]+/g,' ').replace(/[&<>|\\`*_\[\]#~!]/g, char => '&#' + char.charCodeAt(0) + ';');

function summarizeScores(rows) {
  let first = null;
  let last = null;
  let peak = null;
  for (const row of rows) {
    if (!Number.isFinite(row.stress)) continue;
    first ??= row;
    last = row;
    if (!peak || row.stress > peak.stress) peak = row;
  }
  return {first, last, peak};
}

function questionRows(questions, telemetry) {
  let cursor = 0;
  return questions.map((question,i) => {
    const end = questions[i + 1]?.time ?? Infinity;
    while (cursor < telemetry.length && telemetry[cursor].time < question.time) cursor++;
    const start = cursor;
    while (cursor < telemetry.length && telemetry[cursor].time < end) cursor++;
    const {peak} = summarizeScores(telemetry.slice(start,cursor));
    const onset = question.latency === null ? '未检测到' : elapsed(question.time + question.latency);
    const latency = question.latency === null ? '—' : elapsed(question.latency);
    const high = peak ? peak.stress.toFixed(0) + ' / 100（第 ' + elapsed(peak.time) + '）' : '无有效读数';
    return '| ' + safeMarkdown(question.text) + ' | ' + elapsed(question.time) + ' | ' + onset + ' | ' + latency + ' | ' + high + ' |';
  });
}

function markdown(data) {
  const {first,last,peak} = summarizeScores(data.telemetry);
  const answered = data.questions.filter(question => Number.isFinite(question.latency)).length;
  const peakText = peak ? peak.stress.toFixed(0) + ' / 100，出现在会话第 ' + elapsed(peak.time) : '无有效读数';
  const interval = first ? '从第 ' + elapsed(first.time) + ' 到第 ' + elapsed(last.time) : '暂无有效读数';
  return [
    '# VeriPulse AI · 音画监测报告',
    '',
    '## 本次记录',
    '',
    '- 数据来源：' + data.source,
    '- 个人基线：' + (data.baseline.length ? '已完成 10 秒校准' : '未完成校准'),
    '- 压力指数有效读数的首末时间：' + interval,
    '- 提问：' + data.questions.length + ' 次，检测到 ' + answered + ' 次回答起点。',
    '- 最高压力指数：' + peakText,
    '- 峰值抓拍：' + data.events.length + ' 条。',
    '',
    '这些读数描述相对个人基线的音画变化，不能用于判断回答真假。',
    '',
    '## 按提问查看',
    '',
    ...(data.questions.length ? [
      '时间从当前会话开始计算。每道题的最高指数取自标记后至下一道题标记前的有效读数。',
      '',
      '| 问题 | 问完并点击的时刻 | 检测到开口的时刻 | 回答潜伏期 | 本题最高指数 |',
      '| --- | ---: | ---: | ---: | --- |',
      ...questionRows(data.questions,data.telemetry)
    ] : ['本次会话没有标记提问。']),
    '',
    '## 峰值抓拍记录',
    '',
    ...(data.events.length ? [
      '| 会话时刻 | 压力指数 | 当时关联的问题 | 主要信号变化 |',
      '| ---: | ---: | --- | --- |',
      ...data.events.map(event => '| ' + elapsed(event.time) + ' | ' + event.score.toFixed(0) + ' / 100 | ' +
        safeMarkdown(event.question) + ' | ' + (event.reasons.map(safeMarkdown).join('；') || '暂无单项说明') + ' |'),
      '',
      ...(data.events.some(event => event.image) ? ['抓拍图像可在同一会话的 JSON 导出中查看。'] : [])
    ] : ['本次未达到抓拍条件。']),
    '',
    '## 术语说明',
    '',
    '| 术语 | 读法 |',
    '| --- | --- |',
    '| 个人基线 | 用约 10 秒平常说话的音画信号，建立本次会话的个人参照。 |',
    '| 特征偏离（Z-Score，单位 σ） | 表示当前特征距校准均值多少个标准差。+2σ 表示高出 2 个标准差，−2σ 表示低 2 个标准差。 |',
    '| 基频（F0，单位 Hz） | 估计声音每秒振动的次数，用来描述音调。 |',
    '| 语音活动检测（VAD） | 根据麦克风信号估计何时开始发声、何时停顿。背景噪声可能影响判定。 |',
    '| 回答潜伏期 | 从提问者点击计时到系统检测到下一次开口的间隔。未检出时不填数值。 |',
    '| 认知压力指数（0–100） | 把视觉和音频特征相对基线的变化合成一个分数。分数越高，表示系统观察到的偏离越明显。 |',
    '| 峰值抓拍 | 指数超过 70 并持续至少 0.6 秒时保存的画面及信号说明。最高指数可能未满足抓拍条件。 |',
    '',
    '## 个人基线明细',
    '',
    ...(data.baseline.length ? [
      '| 特征 | 校准均值 | 标准差 | 有效帧 |',
      '| --- | ---: | ---: | ---: |',
      ...data.baseline.map(({mean,sigma,count},i) => '| ' + labels[i] + ' | ' + (mean?.toFixed(4) ?? '—') + ' | ' + (sigma?.toFixed(4) ?? '—') + ' | ' + count + ' |')
    ] : ['尚未完成个人基线校准。'])
  ].join('\n');
}


export function download(format,data) {
  const content = format === 'json' ? JSON.stringify(data,null,2) : markdown(data);
  const url = URL.createObjectURL(new Blob([content],{type:format === 'json' ? 'application/json' : 'text/markdown;charset=utf-8'}));
  const anchor = element('a');
  anchor.href = url; anchor.download = 'veripulse-report.' + format;
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url),1500);
}
