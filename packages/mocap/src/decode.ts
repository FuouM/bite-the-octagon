// Footage frames for a bake: ffmpeg decodes the video stream to raw RGB on its stdout, and its showinfo filter prints
// the presentation time of each frame on stderr (the file's own times: -copyts). Frames pass through one to one
// (-fps_mode passthrough), so a phone clip with a variable frame rate keeps the real time of each frame.
import type { Frame } from './infer';

export interface VideoInfo { w: number; h: number; fps: number; duration: number }

/** The size (after the rotation of the stream), rate and length of the first video stream. */
export function probeVideo(file: string): VideoInfo {
  const r = Bun.spawnSync(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,avg_frame_rate,r_frame_rate:stream_side_data=rotation:format=duration', '-of', 'json', file]);
  if (r.exitCode !== 0) throw new Error(`ffprobe ${file}: ${r.stderr.toString().trim()}`);
  const j = JSON.parse(r.stdout.toString()) as { streams?: { width: number; height: number; avg_frame_rate: string; r_frame_rate: string; side_data_list?: { rotation?: number }[] }[]; format?: { duration?: string } };
  const s = j.streams?.[0];
  if (!s) throw new Error(`${file}: no video stream`);
  const rot = Math.abs(s.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
  const rate = (q: string) => { const [a, b] = q.split('/').map(Number); return b ? a! / b : 0; };
  return { w: rot ? s.height : s.width, h: rot ? s.width : s.height, fps: rate(s.avg_frame_rate) || rate(s.r_frame_rate), duration: Number(j.format?.duration ?? NaN) };
}

/** The frames of `file` from footage second `from` to `to`, each with its time. */
export async function* decodeFrames(file: string, info: VideoInfo, from: number, to: number): AsyncGenerator<Frame & { t: number }> {
  const size = info.w * info.h * 3;
  const p = Bun.spawn(['ffmpeg', '-hide_banner', '-nostdin', '-copyts', '-ss', String(from), '-t', String(to - from), '-i', file, '-map', '0:v:0',
    '-vf', 'showinfo', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { stdout: 'pipe', stderr: 'pipe' });
  const times: number[] = [];
  let errText = '';
  const wake: { fn: (() => void) | null } = { fn: null };
  const errDone = (async () => {
    const dec = new TextDecoder();
    let rest = '';
    for await (const c of p.stderr) {
      const s = rest + dec.decode(c, { stream: true }), lines = s.split(/\r?\n/);
      rest = lines.pop()!;
      for (const l of lines) {
        const m = l.includes('Parsed_showinfo') && l.includes(' n:') ? /pts_time:(-?[0-9.]+)/.exec(l) : null;
        if (m) times.push(Number(m[1]));
        else if (!l.includes('Parsed_showinfo')) errText = (errText + l + '\n').slice(-4000);
      }
      wake.fn?.();
    }
    wake.fn?.();
  })();
  let buf = new Uint8Array(size), got = 0, k = 0;
  // a reader that stops early (a break, a return) ends ffmpeg
  try {
    for await (const c of p.stdout) {
      let off = 0;
      while (off < c.length) {
        const n = Math.min(size - got, c.length - off);
        buf.set(c.subarray(off, off + n), got);
        got += n;
        off += n;
        if (got === size) {
          // the time of frame k: showinfo prints it before ffmpeg writes the frame, but the pipes are read apart
          while (times.length <= k) {
            const next = Promise.withResolvers<false>();
            wake.fn = () => next.resolve(false);
            const done = await Promise.race([errDone.then(() => true), next.promise]);
            wake.fn = null;
            if (done && times.length <= k) throw new Error(`ffmpeg gave frame ${k} without its time`);
          }
          yield { rgb: buf, w: info.w, h: info.h, t: times[k]! };
          k++;
          buf = new Uint8Array(size);
          got = 0;
        }
      }
    }
  } finally {
    if (p.exitCode === null) p.kill();
  }
  await errDone;
  const code = await p.exited;
  if (code !== 0) throw new Error(`ffmpeg exited with ${code}: ${errText.trim().split('\n').slice(-5).join(' | ')}`);
}
