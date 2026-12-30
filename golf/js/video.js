// Exact frame access to a recorded clip, decoded on the device.
import { Input, ALL_FORMATS, BlobSource, VideoSampleSink, EncodedPacketSink } from '../vendor/mediabunny.js';

export async function openClip(blob) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack().catch(() => null);
  if (!track) throw new Error('That file has no video this browser can read.');
  if (!(await track.canDecode())) throw new Error('This browser cannot decode that video. Use Safari on iOS 17 or later.');
  const times = [];
  for await (const p of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) times.push(p.timestamp);
  times.sort((a, b) => a - b);
  if (times.length < 12) throw new Error('That clip is too short.');
  const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b), dt = gaps[gaps.length >> 1];
  const sink = new VideoSampleSink(track);
  // Mid-frame timestamps avoid landing on the previous frame through rounding.
  const inside = t => t + dt * 0.25;
  return {
    times, dt, fps: 1 / dt, width: track.displayWidth, height: track.displayHeight,
    index: t => { let lo = 0, hi = times.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; times[m] <= t + dt * 0.3 ? lo = m : hi = m - 1; } return lo; },
    async draw(t, ctx) {
      const s = await sink.getSample(inside(t));
      if (!s) return false;
      s.draw(ctx, 0, 0, ctx.canvas.width, ctx.canvas.height); s.close(); return true;
    },
    // Calls fn(t) after each requested frame is painted.
    async each(ts, ctx, fn) {
      let i = 0;
      for await (const s of sink.samplesAtTimestamps(ts.map(inside))) {
        const t = ts[i++];
        if (!s) continue;
        s.draw(ctx, 0, 0, ctx.canvas.width, ctx.canvas.height); s.close();
        await fn(t);
      }
    },
    close: () => input.dispose?.(),
  };
}
