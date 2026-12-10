import {createAudio} from './audio.js';
import {Features, calibrate, normalize, labels} from './features.js';
import {Fusion, contributions} from './ml.js';
import {createVision} from './vision.js';
import {$, capture, createUI, download, drawChart, elapsed} from './ui.js';

const ui = createUI();
const empty = () => Array(8).fill(null);
let connected = false, starting = false, generation = 0;
let stream, context, vision, audio;
let engine, fusion, epoch, baseline, phase, trace, events, questions;
let lastAudio, lastFeature, lastDraw, highSince, lastCapture, peak;
let currentAudio, currentFace, job, endedAt;
const status = message => { $('status').textContent = message; };
const baselinePrompt = '请平静说出今天的早餐和现在的时间，并继续用平常语速描述一件日常小事。';

function syncControls() {
  const busy = starting || phase === 'calibration';
  $('calibrate').disabled = busy || !connected;
  $('ask').disabled = busy || !connected || !baseline.length;
  const recording = connected && phase === 'monitor';
  $('endSession').hidden = !recording && (starting || endedAt === null || !baseline.length);
  $('endSession').textContent = recording ? '结束记录' : '本次报告';
  $('liveSource').disabled = starting;
  $('liveSource').textContent = starting ? '正在连接…' : connected ? '断开设备' : '连接摄像头和麦克风';
  $('liveSource').classList.toggle('primary',!connected);
  const preview = connected || Boolean(starting && stream);
  $('video').hidden = !preview;
  $('mesh').hidden = !connected;
  $('cameraPlaceholder').hidden = preview;
  $('sourceStatus').textContent = starting ? '正在连接' : connected ? '设备已连接' : '设备未连接';
  $('sensorBadge').textContent = connected ? '端侧视觉 · ' + vision.delegate : starting ? '正在启动' : '等待连接';
}

function setPhase(next, message) {
  phase = next;
  $('progress').hidden = next !== 'calibration';
  $('progress').value = 0;
  status(message);
  syncControls();
}

function reset(t) {
  engine = new Features(); fusion = new Fusion();
  epoch = t; baseline = []; trace = []; events = []; questions = [];
  currentAudio = currentFace = null; job = null; peak = null; highSince = null;
  endedAt = null;
  lastAudio = lastFeature = lastDraw = lastCapture = -Infinity;
  ui.events(events); ui.features(empty());
  $('score').textContent = '—';
  $('vad').textContent = $('pitch').textContent = $('latency').textContent = '—';
  setPhase('ready', connected ? '摄像头和麦克风已连接，可以开始校准。' : '连接摄像头和麦克风后开始校准。');
}

function closeMedia() {
  audio?.close(); vision?.close();
  stream?.getTracks().forEach(track => track.stop());
  if (context && context.state !== 'closed') void context.close().catch(() => {});
  $('video').srcObject = null;
  context = stream = audio = vision = null;
}

function disconnect(message = '设备已断开，仍可导出这次会话的报告。') {
  generation++;
  if (connected) endedAt = performance.now();
  connected = starting = false;
  closeMedia();
  currentAudio = currentFace = job = null;
  $('vad').textContent = $('pitch').textContent = '—';
  if (questions.at(-1)?.mark.latency === null) $('latency').textContent = '未检测到';
  setPhase('ready',message);
}

$('liveSource').onclick = async () => {
  if (connected) { disconnect(); return; }
  if (!navigator.mediaDevices?.getUserMedia || !(window.AudioContext || window.webkitAudioContext)) {
    status('需要 HTTPS 或 localhost，以及支持音视频采集的浏览器。');
    return;
  }
  const attempt = ++generation;
  starting = true;
  ui.view('sensor');
  syncControls();
  status('正在请求摄像头和麦克风权限。');
  $('sourceStatus').textContent = '正在连接';
  let timer;
  function deadline(ms, message) {
    clearTimeout(timer);
    return new Promise((_, reject) => {
      timer = setTimeout(() => reject(new DOMException(message,'TimeoutError')),ms);
    });
  }
  try {
    context = new (window.AudioContext || window.webkitAudioContext)();
    const resumed = context.resume().then(() => true, () => false);
    const opening = navigator.mediaDevices.getUserMedia({
      video: {width:{ideal:640},height:{ideal:480},facingMode:'user'},
      audio: {echoCancellation:true,autoGainControl:false,noiseSuppression:true}
    });
    void opening.then(incoming => {
      if (attempt !== generation) incoming.getTracks().forEach(track => track.stop());
    }, () => {});
    const deviceDeadline = deadline(25000,'设备连接超时');
    const incoming = await Promise.race([opening, deviceDeadline]);
    if (attempt !== generation) return;
    stream = incoming;
    status('已连接设备，正在启动音画预览。');
    syncControls();
    const ended = () => { if (attempt === generation) disconnect('设备连接已中断，可以重新连接。'); };
    stream.getTracks().forEach(track => track.addEventListener('ended', ended, {once:true}));
    if (!await Promise.race([resumed,deviceDeadline])) throw new Error('音频初始化失败');
    if (attempt !== generation) return;
    audio = createAudio(context,stream);
    $('video').srcObject = stream;
    $('video').muted = true;
    await Promise.race([$('video').play(), deviceDeadline]);
    if (attempt !== generation) return;
    status('音画预览已启动，正在加载 MediaPipe 视觉模型。');
    const loading = createVision($('video'),$('mesh'));
    void loading.then(detector => { if (attempt !== generation) detector.close(); }, () => {});
    const modelDeadline = deadline(60000,'MediaPipe 视觉模型加载超时');
    const detector = await Promise.race([loading, modelDeadline]);
    if (attempt !== generation) return;
    vision = detector;
    starting = false;
    connected = true;
    reset(performance.now());
  } catch (error) {
    if (attempt !== generation) return;
    const message = error.name === 'NotAllowedError' ? '设备权限未授予' :
      error.name === 'NotFoundError' ? '没有找到摄像头或麦克风' :
      error.name === 'TimeoutError' ? error.message : '设备或视觉模型加载失败';
    disconnect(message + '。请检查权限和设备后重试。');
  } finally {
    clearTimeout(timer);
  }
};
window.addEventListener('pagehide', () => disconnect());

$('calibrate').onclick = () => {
  const t = performance.now();
  reset(t);
  job = {start:t, rows:[]};
  setPhase('calibration',baselinePrompt);
};

function ask(t) {
  const text = $('question').value.trim();
  if (!text) { status('请输入提问内容。'); $('question').focus(); return; }
  const mark = engine.mark(t);
  questions.push({t, time:t-epoch, text, mark});
  ui.view('telemetry');
  status('已标记提问结束时刻。等待下一次语音起点。');
}
$('ask').onclick = () => ask(performance.now());
$('endSession').onclick = () => {
  if (connected) disconnect('记录已结束，可以导出本次报告。');
  $('reportDialog').showModal();
};


function calibration(t, raw) {
  const age = t - job.start;
  $('progress').value = Math.min(1, age / 10000);
  if (age >= 1000) job.rows.push(raw);
  if (age < 10000) {
    const left = Math.ceil((10000 - age) / 1000);
    if (job.left !== left) {
      job.left = left;
      status('校准剩余 ' + left + ' 秒。' + '请继续平静说话。');
    }
    return;
  }
  const result = calibrate(job.rows);
  job = null;
  if (result.some(entry => entry.sigma === null)) {
    const missing = result.flatMap((entry,i) => entry.sigma === null ? [labels[i]] : []);
    setPhase('ready','有效样本不足：' + missing.join('、') + '。请确认面部入镜，并在校准时持续平静说话。');
    return;
  }
  baseline = result;
  setPhase('monitor','基线已建立。请先念完问题，再点击计时按钮。');
}

function monitor(t,z,raw,signals) {
  const prediction = fusion.update(t,z);
  const {stress:score, visual, audio:voice} = prediction;
  $('score').textContent = score === null ? '—' : score.toFixed(0);
  trace.push({t,time:t-epoch,stress:score,visual,audio:voice,z,raw,signals});
  if (!(score > 70)) { highSince = null; peak = null; return; }
  highSince ??= t;
  if (t - lastCapture < 5000) return;
  const question = questions.at(-1);
  if (!peak || score > peak.score) {
    const ranked = contributions(z).map((value,i) => ({value,i})).filter(item => item.value >= 0.8)
      .sort((a,b) => b.value-a.value).slice(0,3);
    const reasons = ranked.map(({i}) => {
      const name = i === 0 ? (z[i] < 0 ? '眨眼抑制' : '眨眼增多') :
        i === 4 ? (z[i] < 0 ? '头部活动减少' : '头部活动增多') :
        i === 7 ? (z[i] > 0 ? '尾段能量下降' : '尾段能量上升') : labels[i];
      return name + '（' + (z[i] > 0 ? '+' : '') + z[i].toFixed(1) + 'σ）';
    });
    const latency = question?.mark.latency;
    if (latency != null) reasons.unshift('回答潜伏期 ' + elapsed(latency));
    peak = {time:t-epoch,score,z,question:question?.text ?? '未标记提问',reasons,image:capture()};
  }
  if (t - highSince < 600) return;
  events.push(peak);
  lastCapture = t; peak = null; highSince = t;
  ui.events(events);
}

function update(t) {
  if (t - lastDraw >= 32) {
    drawChart($('chart'),endedAt ?? t,trace.slice(-225),questions.slice(-100));
    lastDraw = t;
  }
  if (!connected) return;
  let face;
  try {
    face = vision?.read();
    if (face) {
      engine.addVision(t,face);
      currentFace = {t, ...face};
    }
    if (t - lastAudio >= 49) {
      currentAudio = audio?.read();
      if (currentAudio) {
        const mark = engine.question;
        const waiting = mark?.latency === null && questions.at(-1)?.mark === mark;
        engine.addAudio(t,currentAudio);
        if (waiting && mark.latency !== null && phase === 'monitor') status('已检出回答起点，潜伏期 ' + mark.latency.toFixed(0) + ' 毫秒。');
      }
      lastAudio = t;
    }
  } catch {
    disconnect('传感器读取失败，可以重新连接设备。');
    return;
  }
  if (t - lastFeature < 98) return;
  lastFeature = t;
  const raw = engine.read(t);
  const z = baseline.length ? normalize(raw,baseline) : empty();
  ui.features(z);
  $('vad').textContent = currentAudio ? (currentAudio.speaking ? '发声中' : '静音') : '—';
  $('pitch').textContent = currentAudio?.f0 ? currentAudio.f0.toFixed(0) + ' Hz' : '—';
  const marked = questions.at(-1)?.mark;
  $('latency').textContent = marked ? (marked.latency === null ? '等待发声' : marked.latency.toFixed(0) + ' ms') : '—';
  if (phase === 'calibration') calibration(t,raw);
  else if (phase === 'monitor') monitor(t,z,raw,{vision:currentFace && t-currentFace.t <= 400 ? {shape:currentFace.shape,pose:currentFace.pose} : null, audio:currentAudio ?? null});
}

for (const format of ['txt','json']) $(format).onclick = () => download(format,{
  source:'摄像头与麦克风',
  baseline,
  questions:questions.map(({time,text,mark}) => ({time,text,latency:mark.latency})),
  events, telemetry:trace.map(({t,...row}) => row)
});

reset(performance.now());
function frame() {
  requestAnimationFrame(frame);
  update(performance.now());
}
requestAnimationFrame(frame);
