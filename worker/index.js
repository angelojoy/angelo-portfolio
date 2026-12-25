// Serves videos in chunks (HTTP range requests).
// Cloudflare's static hosting always sends the whole file, and Safari and
// iPhones won't reliably play a video that way. Only the video paths listed
// under run_worker_first in wrangler.jsonc come through here.

export default {
  async fetch(request, env) {
    const asset = await env.ASSETS.fetch(request);
    if (asset.status !== 200) return asset;

    const headers = new Headers(asset.headers);
    headers.set('Accept-Ranges', 'bytes');
    const whole = () => new Response(asset.body, { status: 200, headers });

    const wanted = request.headers.get('Range');
    if (request.method !== 'GET' || !wanted || !asset.body) return whole();

    // If-Range: only resume when the browser's partial copy is of this same file
    const ifRange = request.headers.get('If-Range');
    if (ifRange && ifRange !== asset.headers.get('ETag')) return whole();

    const size = await sizeOf(asset, request.url, env);
    const range = parseRange(wanted, size);
    if (range === null) return whole();
    if (range === 'unsatisfiable') {
      await asset.body.cancel();
      headers.set('Content-Range', `bytes */${size}`);
      headers.delete('Content-Length');
      return new Response(null, { status: 416, headers });
    }

    const { start, end } = range;
    const length = end - start + 1;
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    headers.set('Content-Length', String(length));
    const { readable, writable } = new FixedLengthStream(length);
    // A viewer skipping ahead or leaving drops the connection; that isn't an error
    copyRange(asset.body, writable, start, length).catch(() => {});
    return new Response(readable, { status: 206, headers });
  },
};

// Files read through the ASSETS binding can arrive without a Content-Length, so
// count the bytes once and remember the answer until the file changes.
const sizes = new Map();
async function sizeOf(asset, url, env) {
  const stated = Number(asset.headers.get('Content-Length'));
  if (stated) return stated;
  const key = `${new URL(url).pathname} ${asset.headers.get('ETag')}`;
  if (!sizes.has(key)) {
    const copy = await env.ASSETS.fetch(url);
    let size = 0;
    for await (const chunk of copy.body) size += chunk.byteLength;
    sizes.set(key, size);
  }
  return sizes.get(key);
}

// "bytes=0-1", "bytes=500-" or "bytes=-500". Returns null for anything else
// (including several ranges at once), which means "send the whole file".
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) {
    const last = Number(m[2]);
    return last ? { start: Math.max(0, size - last), end: size - 1 } : 'unsatisfiable';
  }
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (m[2] && Number(m[2]) < start) return null;
  return start >= size ? 'unsatisfiable' : { start, end };
}

// Streams just the requested bytes, so a large video is never held in memory
async function copyRange(body, writable, start, length) {
  const reader = body.getReader();
  const writer = writable.getWriter();
  let skip = start;
  let left = length;
  try {
    while (left > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      if (skip >= value.byteLength) {
        skip -= value.byteLength;
        continue;
      }
      const part = value.subarray(skip, skip + left);
      skip = 0;
      left -= part.byteLength;
      await writer.write(part);
    }
    await writer.close();
  } catch (error) {
    await writer.abort(error).catch(() => {});
    throw error;
  } finally {
    await reader.cancel().catch(() => {});
  }
}
