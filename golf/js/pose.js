import { PoseLandmarker } from '../vendor/vision_bundle.js';
let ready;
const url = f => new URL('../vendor/' + f, import.meta.url).href;
// CPU on purpose: GPU results vary between iOS versions, and nothing here is live.
export const loadPose = () => ready ||= PoseLandmarker.createFromOptions(
  { wasmLoaderPath: url('vision_wasm_internal.js'), wasmBinaryPath: url('vision_wasm_internal.wasm') },
  { baseOptions: { modelAssetPath: url('pose_landmarker_full.task'), delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 1 },
).catch(e => { ready = null; throw e; });

export function detect(lm, canvas, t) {
  const r = lm.detect(canvas), a = r.landmarks[0], w = r.worldLandmarks[0], k = canvas.height / canvas.width;
  return a ? { t, p: a.map(q => ({ x: q.x, y: q.y * k })), w: w.map(q => ({ x: q.x, y: q.y, z: q.z })) } : null;
}
