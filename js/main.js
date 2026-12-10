import {createAudio} from './audio.js';
import {Demo, drawAvatar} from './demo.js';
import {Features, calibrate, normalize, labels} from './features.js';
import {Fusion, contributions, train, predict} from './ml.js';
import {createVision} from './vision.js';
import {$, capture, createUI, download, drawChart, elapsed} from './ui.js';

const ui = createUI();
const demo = new Demo();
const scenarioButtons = Array.from($('scenarios').querySelectorAll('button'));
const empty = () => Array(8).fill(null);
let source = 'demo', starting = false, generation = 0;
let stream, context, vision, audio;
let engine, fusion, epoch, baseline, model, phase, trace, events, questions;
let lastAudio, lastFeature, lastDraw, highSince, lastCapture, peak;
let currentAudio, currentFace, job;
const status = message => { $('status').textContent = message; };
const minimumTrainingFrames = 8;
const baselinePrompt = '请平静说出今天的早餐和现在的时间，并继续用平常语速描述一件日常小事。';
const trainingPrompts = [
  '真实陈述：说出你今天到过的一个地点。',
  '编造陈述：假装你今天去过月球，描述看到的景象。',
  '真实陈述：描述你身边的一件物品。',
  '编造陈述：虚构你收到神秘包裹的经过。',
  '真实陈述：说说你最近吃过的一顿饭。',
  '编造陈述：假装你昨天乘潜艇旅行，描述一路所见。'
];

function syncControls() {
  const busy = starting || phase === 'calibration' || phase === 'training';
  $('calibrate').disabled = busy;
  $('train').disabled = busy || !baseline.length;
  $('trainingLength').disabled = busy;
  $('ask').disabled = busy || !baseline.length;
  $('model').disabled = busy || !baseline.length;
  $('scenarios').hidden = source !== 'demo';
  $('demoSource').setAttribute('aria-pressed', String(source === 'demo' && !starting));
  $('liveSource').setAttribute('aria-pressed', String(source === 'live' || starting));
  $('liveSource').disabled = starting || source === 'live';
  $('video').hidden = source !== 'live' && !(starting && stream);
  $('mesh').hidden = source !== 'live';
  $('avatar').hidden = source !== 'demo' || Boolean(starting && stream);
  ['step1','step2','step3'].forEach((id,i) => $(id).classList.toggle('active',
    i === (phase === 'training' ? 1 : phase === 'monitor' ? 2 : 0)));
  scenarioButtons.forEach((button,i) => {
    button.disabled = busy;
    button.setAttribute('aria-pressed',String(demo.scenario === i));
  });
}

function setPhase(next, message) {
  phase = next;
  $('progress').hidden = !['calibration','training'].includes(next);
  $('progress').value = 0;
  status(message);
  syncControls();
}

function reset(t) {
  engine = new Features(); fusion = new Fusion();
  epoch = t; baseline = []; model = null; trace = []; events = []; questions = [];
  currentAudio = currentFace = null; job = null; peak = null; highSince = null;
  lastAudio = lastFeature = lastDraw = lastCapture = -Infinity;
  demo.silenceUntil = 0; demo.set(0,t);
  ui.events(events); ui.model(null); ui.features(empty());
  $('score').textContent = '—';
  $('sync').textContent = '等待校准';
  $('sourceStatus').textContent = source === 'demo' ? '模拟信号在线' : '真实设备在线';
  $('sensorBadge').textContent = source === 'demo' ? '合成输入' : '端侧视觉 · ' + vision.delegate;
  setPhase('ready', source === 'demo' ? '模拟器已就绪。先采集个人基线，再提问或训练模型。' : '摄像头和麦克风已连接，可以开始校准。');
}

function closeMedia() {
  audio?.close(); vision?.close();
  stream?.getTracks().forEach(track => track.stop());
  if (context && context.state !== 'closed') void context.close().catch(() => {});
  $('video').srcObject = null;
  context = stream = audio = vision = null;
}

function useDemo(message) {
  generation++;
  starting = false;
  closeMedia();
  if (source !== 'demo') {
    source = 'demo';
    reset(performance.now());
  }
  $('sourceStatus').textContent = '模拟信号在线';
  syncControls();
  if (message && phase !== 'calibration' && phase !== 'training') status(message);
}

$('demoSource').onclick = () => useDemo('当前使用内置模拟器。');
$('liveSource').onclick = async () => {
  if (!navigator.mediaDevices?.getUserMedia || !(window.AudioContext || window.webkitAudioContext)) {
    useDemo('真实模式需要 HTTPS 或 localhost，以及支持音视频采集的浏览器。模拟器可继续使用。');
    return;
  }
  if (phase === 'calibration' || phase === 'training') return;
  const attempt = ++generation;
  starting = true;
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
    const ended = () => { if (attempt === generation) useDemo('设备连接已中断，已切回模拟器。'); };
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
    source = 'live';
    reset(performance.now());
  } catch (error) {
    if (attempt !== generation) return;
    const message = error.name === 'NotAllowedError' ? '设备权限未授予' :
      error.name === 'NotFoundError' ? '没有找到摄像头或麦克风' :
      error.name === 'TimeoutError' ? error.message : '设备或视觉模型加载失败';
    useDemo(message + '，可继续使用模拟器。');
  } finally {
    clearTimeout(timer);
  }
};
window.addEventListener('pagehide', () => useDemo());

$('calibrate').onclick = () => {
  const t = performance.now();
  reset(t);
  job = {start:t, rows:[]};
  setPhase('calibration',baselinePrompt);
};
$('train').onclick = () => {
  if (!baseline.length) return;
  const t = performance.now();
  job = {count:Number($('trainingLength').value), segment:0, segmentStarted:null, waitStarted:t,
    samples:[], groups:[], current:[], retried:false};
  if (source === 'demo') demo.set(0,t);
  setPhase('training','第 1 / ' + job.count + ' 段 · 等待有效音画。');
};

function ask(t) {
  const text = $('question').value.trim();
  if (!text) { status('请输入提问内容。'); $('question').focus(); return; }
  const mark = engine.mark(t);
  questions.push({t, time:t-epoch, text, mark});
  if (source === 'demo') demo.mark(t);
  status('已标记提问结束时刻。等待下一次语音起点。');
}
$('ask').onclick = () => ask(performance.now());

scenarioButtons.forEach((button,i) => button.onclick = () => {
  demo.set(i,performance.now());
  syncControls();
  status('当前模拟剧情：' + button.textContent + '。');
});

function calibration(t, raw) {
  const age = t - job.start;
  $('progress').value = Math.min(1, age / 10000);
  if (age >= 1000) job.rows.push(raw);
  if (age < 10000) return;
  const result = calibrate(job.rows);
  job = null;
  if (result.some(entry => entry.sigma === null)) {
    const missing = result.flatMap((entry,i) => entry.sigma === null ? [labels[i]] : []);
    setPhase('ready','有效样本不足：' + missing.join('、') + '。请确认面部入镜，并在校准时持续平静说话。');
    return;
  }
  baseline = result;
  setPhase('monitor','基线已建立。现在可以提问、切换剧情，或训练个性化模型。');
}

function training(t, z) {
  if (job.segmentStarted === null) {
    if (z.slice(0,5).every(Number.isFinite) && z[5] !== null) {
      job.segmentStarted = t;
      status('第 ' + (job.segment + 1) + ' / ' + job.count + ' 段 · ' + trainingPrompts[job.segment]);
    } else if (t - job.waitStarted >= 18000) {
      const segment = job.segment + 1;
      job = null;
      setPhase('monitor','样本不足：第 ' + segment + ' 段未检测到有效音画。请保持面部入镜并重试。');
    }
    return;
  }

  const age = t - job.segmentStarted;
  $('progress').value = (job.segment + Math.min(age / 5000,1)) / job.count;
  if (age < 5000) {
    if (age > 800 && z.slice(0,5).every(Number.isFinite) && z[5] !== null) {
      job.current.push({row:z,label:job.segment % 2});
      if (job.current.length === minimumTrainingFrames) {
        status('第 ' + (job.segment + 1) + ' / ' + job.count + ' 段 · ' + trainingPrompts[job.segment] + ' 样本已达标，请继续说到换题。');
      }
    }
    return;
  }

  if (job.current.length < minimumTrainingFrames) {
    if (job.retried) {
      const segment = job.segment + 1, frames = job.current.length;
      job = null;
      setPhase('monitor','样本不足：第 ' + segment + ' 段补录仅采到 ' + frames + ' 帧。请保持面部入镜并重试。');
      return;
    }
    job.retried = true;
    status('第 ' + (job.segment + 1) + ' 段需要补录。保持面部入镜，题目出现后继续说。');
  } else {
    job.samples.push(...job.current);
    job.groups.push({label:job.segment % 2, frames:job.current.length});
    job.segment++;
    job.retried = false;
    if (job.segment === job.count) {
      model = {...train(job.samples), segments:job.groups};
      job = null;
      if (source === 'demo') demo.set(0,t);
      ui.model(model);
      setPhase('monitor','训练完成。可在推理模式中切换至个性化模型。');
      return;
    }
    status('第 ' + (job.segment + 1) + ' / ' + job.count + ' 段 · 等待有效音画。');
  }
  job.current = [];
  job.segmentStarted = null;
  job.waitStarted = t;
  engine = new Features();
  if (source === 'demo') demo.set(job.segment % 2 === 0 ? 0 : 1 + (Math.floor(job.segment / 2) % 2),t);
}

function monitor(t,z,raw,signals) {
  const prediction = fusion.update(t,z);
  const personal = $('model').value === 'personal' && model;
  const probability = model && z.slice(0,5).every(Number.isFinite) && z[5] !== null ? predict(model,z) : null;
  if (model) $('probability').textContent = !personal ? '切换至个性化模型查看实时概率。' : probability === null ? '等待足够音画特征' : '编造标签概率 ' + (probability * 100).toFixed(1) + '%';
  const mode = personal ? '个性化模型' : '多模态融合';
  const {stress:score, visual, audio:voice, sync} = prediction;
  $('score').textContent = score === null ? '—' : score.toFixed(0);
  $('sync').textContent = sync ? '音画异常同步' : visual === null || voice === null ? '信号不完整' : '音画信号在线';
  trace.push({t,time:t-epoch,stress:score,visual,audio:voice,z,raw,signals,mode,probability:personal ? probability : null});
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
    peak = {time:t-epoch,score,z,question:question?.text ?? '未标记提问',reasons,image:capture(source),model:mode};
  }
  if (t - highSince < 600) return;
  events.push(peak);
  lastCapture = t; peak = null; highSince = t;
  ui.events(events);
}

function update(t) {
  const sample = source === 'demo' ? demo.sample(t) : null;
  let face;
  try {
    face = sample?.vision ?? vision?.read();
    if (face) {
      engine.addVision(t,face);
      currentFace = {t, ...face};
    }
    if (t - lastAudio >= 49) {
      currentAudio = sample?.audio ?? audio?.read();
      if (currentAudio) {
        const mark = engine.question;
        const waiting = mark?.latency === null && questions.at(-1)?.mark === mark;
        engine.addAudio(t,currentAudio);
        if (waiting && mark.latency !== null && phase === 'monitor') status('已检出回答起点，潜伏期 ' + mark.latency.toFixed(0) + ' 毫秒。');
      }
      lastAudio = t;
    }
  } catch {
    useDemo('实时传感器读取失败，已切回模拟器。');
    return;
  }
  if (t - lastDraw >= 32) {
    if (sample) drawAvatar($('avatar'),t,sample.vision);
    drawChart($('chart'),t,trace.slice(-225),questions.slice(-100));
    lastDraw = t;
  }
  if (t - lastFeature < 98) return;
  lastFeature = t;
  const raw = engine.read(t);
  const z = baseline.length ? normalize(raw,baseline) : empty();
  ui.features(z);
  const seconds = Math.floor((t-epoch)/1000);
  $('clock').textContent = [Math.floor(seconds/60),seconds%60].map(n => String(n).padStart(2,'0')).join(':');
  $('vad').textContent = currentAudio ? (currentAudio.speaking ? '发声中' : '静音') : '—';
  $('pitch').textContent = currentAudio?.f0 ? currentAudio.f0.toFixed(0) + ' Hz' : '—';
  const marked = questions.at(-1)?.mark;
  $('latency').textContent = marked ? (marked.latency === null ? '等待发声' : marked.latency.toFixed(0) + ' ms') : '—';
  if (phase === 'calibration') calibration(t,raw);
  else if (phase === 'training') training(t,z);
  else if (phase === 'monitor') monitor(t,z,raw,{vision:currentFace && t-currentFace.t <= 400 ? {shape:currentFace.shape,pose:currentFace.pose} : null, audio:currentAudio ?? null});
}

for (const format of ['md','json']) $(format).onclick = () => download(format,{
  source:source === 'demo' ? '内置模拟器' : '摄像头与麦克风',
  baseline, model,
  questions:questions.map(({time,text,mark}) => ({time,text,latency:mark.latency})),
  events, telemetry:trace.map(({t,...row}) => row)
});

reset(performance.now());
function frame() {
  requestAnimationFrame(frame);
  update(performance.now());
}
requestAnimationFrame(frame);
