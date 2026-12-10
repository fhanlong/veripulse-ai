import {labels} from './features.js';

export const $ = id => document.getElementById(id);
export const elapsed = ms => (ms / 1000).toFixed(1) + ' 秒';
const signed = value => value === null ? '—' : (value >= 0 ? '+' : '') + value.toFixed(2);
const palette = ['#64f2c1','#65b8fa','#f6bd6a','#af9cf9'];
const questions = [
  '如果你能把一件物品带进外太空，会带什么？',
  '你上一次迟到时，路上发生了什么？',
  '请描述你昨天回家经过的第一个路口。',
  '如果昨晚收到一封匿名信，它会写什么？'
];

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
  let questionIndex = -1;
  function next() {
    questionIndex = (questionIndex + 1) % questions.length;
    $('question').value = questions[questionIndex];
  }
  $('next').onclick = next;
  next();
  return {
    next,
    features(z) { bars.forEach((item,i) => updateBar(item,z[i],6,' σ')); },
    model(model) {
      $('modelStats').hidden = !model;
      $('model').options[1].disabled = !model;
      $('weights').replaceChildren();
      $('probability').textContent = '';
      if (!model) { $('model').value = 'fusion'; return; }
      $('accuracy').textContent = '训练集准确率 ' + (100 * model.accuracy).toFixed(1) + '% · ' + model.count + ' 帧 · ' + model.elapsed.toFixed(1) + ' 毫秒';
      const max = Math.max(0.01, ...model.weights.map(Math.abs));
      model.weights.map((value,i) => ({value, label:labels[i]})).sort((a,b) => Math.abs(b.value)-Math.abs(a.value)).forEach(({value,label}) => {
        const item = bar(label);
        updateBar(item,value,max,'');
        $('weights').append(item.row);
      });
    },
    events(events) {
      $('eventCount').textContent = events.length + ' 条事件 · 指数超过 70 并持续 0.6 秒时抓拍';
      $('gallery').replaceChildren();
      if (!events.length) $('gallery').append(element('p','暂无抓拍。校准后可试用「紧张停顿」或「强装镇定」。','empty'));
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

export function capture(mode) {
  const source = mode === 'demo' ? $('avatar') : $('video');
  if (mode === 'live' && source.readyState < 2) return null;
  const image = document.createElement('canvas');
  image.width = 320; image.height = 210;
  const c = image.getContext('2d');
  c.fillStyle = '#102328'; c.fillRect(0,0,320,210);
  const w = source.videoWidth || source.width;
  const h = source.videoHeight || source.height;
  if (!w || !h) return null;
  const factor = Math.min(320/w,210/h), x = (320-w*factor)/2, y = (210-h*factor)/2;
  if (mode === 'live') { c.translate(320,0); c.scale(-1,1); }
  c.drawImage(source,x,y,w*factor,h*factor);
  if (mode === 'live' && $('mesh').width === w) c.drawImage($('mesh'),x,y,w*factor,h*factor);
  return image.toDataURL('image/jpeg',0.74);
}

const safeMarkdown = value => String(value).replace(/[\r\n]+/g,' ').replace(/[&<>|\\`*_\[\]#~!]/g, char => '&#' + char.charCodeAt(0) + ';');

function markdown(data) {
  const model = data.model;
  return [
    '# VeriPulse AI · 审讯分析报告', '', '数据源：' + data.source,
    '测量对象：认知负荷、生理唤醒与基线偏离的代理信号。结果不能作为司法或事实测谎依据。',
    '', '## 个人基线', '', '| 特征 | 均值 | 标准差 | 有效帧 |', '| --- | ---: | ---: | ---: |',
    ...data.baseline.map(({mean,sigma,count},i) => '| ' + labels[i] + ' | ' + (mean?.toFixed(4) ?? '—') + ' | ' + (sigma?.toFixed(4) ?? '—') + ' | ' + count + ' |'),
    '', '## 个性化模型', '',
    ...(model ? ['训练集准确率：' + (model.accuracy * 100).toFixed(1) + '%，样本 ' + model.count + ' 帧，偏置 ' + model.bias.toFixed(4) + '。', '',
      ...model.weights.map((weight,i) => '- ' + labels[i] + '：' + signed(weight))] : ['本次会话尚未训练模型。']),
    '', '## 提问记录', '',
    ...data.questions.map(q => '- ' + elapsed(q.time) + ' · ' + safeMarkdown(q.text) + ' · 潜伏期 ' + (q.latency === null ? '未检出' : q.latency.toFixed(0) + ' 毫秒')),
    '', '## 峰值事件', '',
    ...(data.events.length ? data.events.map(e => '- ' + elapsed(e.time) + ' · 指数 ' + e.score.toFixed(0) + ' · ' + safeMarkdown(e.question) + ' · ' + e.reasons.join(' · ') + ' · ' + e.model) : ['本次会话没有达到抓拍条件的事件。'])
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
