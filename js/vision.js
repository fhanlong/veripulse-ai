const cdn = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
const modelAssetPath = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
export const shapeKeys = ['browInnerUp','jawOpen', ...['eyeBlink','eyeLookOut','eyeLookIn','eyeLookUp','eyeLookDown','browDown','mouthPress','mouthSmile','mouthFrown'].flatMap(key => [key + 'Left', key + 'Right'])];

export function euler(matrix) {
  const m = matrix?.data;
  if (!m || m.length < 16) return null;
  const norm = Math.hypot(m[0], m[4], m[8]) || 1;
  const yaw = Math.asin(Math.max(-1, Math.min(1, -m[8] / norm)));
  const pitch = Math.atan2(m[9], m[10]);
  const roll = Math.atan2(m[4], m[0]);
  return [yaw, pitch, roll].map(angle => angle * 180 / Math.PI);
}

export async function createVision(video, canvas) {
  const {FilesetResolver, FaceLandmarker} = await import(cdn + '/vision_bundle.mjs');
  const files = await FilesetResolver.forVisionTasks(cdn + '/wasm');
  const create = delegate => FaceLandmarker.createFromOptions(files, {
    baseOptions: {modelAssetPath, delegate}, runningMode: 'VIDEO', numFaces: 1,
    outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true
  });
  let delegate = 'GPU';
  let detector;
  try { detector = await create(delegate); }
  catch { delegate = 'CPU'; detector = await create(delegate); }
  const ctx = canvas.getContext('2d');
  const contours = [
    ...FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, ...FaceLandmarker.FACE_LANDMARKS_LEFT_EYE,
    ...FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, ...FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW,
    ...FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW, ...FaceLandmarker.FACE_LANDMARKS_LIPS,
    ...FaceLandmarker.FACE_LANDMARKS_NOSE ?? []
  ];
  let lastVideoTime = -1;
  return {
    delegate,
    read() {
      if (video.readyState < 2 || !video.videoWidth || video.currentTime === lastVideoTime) return null;
      lastVideoTime = video.currentTime;
      const result = detector.detectForVideo(video, performance.now());
      const w = video.videoWidth, h = video.videoHeight;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.clearRect(0, 0, w, h);
      const points = result.faceLandmarks[0];
      if (!points) return null;
      ctx.strokeStyle = '#61ffcb'; ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (const {start, end} of contours) {
        ctx.moveTo(points[start].x * w, points[start].y * h);
        ctx.lineTo(points[end].x * w, points[end].y * h);
      }
      ctx.stroke();
      ctx.fillStyle = '#8ffff1';
      points.forEach(({x,y}, i) => {
        ctx.beginPath();
        ctx.arc(x * w, y * h, i === 468 || i === 473 ? 3 : 1, 0, Math.PI * 2);
        ctx.fill();
      });
      const coefficients = new Map(result.faceBlendshapes[0]?.categories.map(item => [item.categoryName, item.score]));
      const pose = euler(result.facialTransformationMatrixes[0]);
      if (!pose || !coefficients.size) return null;
      return {pose, shape: Object.fromEntries(shapeKeys.map(key => [key, coefficients.get(key) ?? 0]))};
    },
    close() { detector.close(); }
  };
}
