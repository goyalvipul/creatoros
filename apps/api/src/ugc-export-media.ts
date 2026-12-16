import { createReadStream } from 'node:fs';
import type { FastifyReply } from 'fastify';
import { videoByteRange } from './video-byte-range';

/** Send bytes directly, never through a JSON response envelope. */
export function sendUgcVideo(
  reply: FastifyReply,
  header: string | undefined,
  file: { path: string; size: number },
) {
  const range = videoByteRange(header, file.size);
  reply.header('cache-control', 'private, no-store, no-transform');
  reply.header('accept-ranges', 'bytes');
  if (range.status === 416)
    return reply
      .code(416)
      .header('content-range', 'bytes */' + file.size)
      .send();
  reply.header('content-type', 'video/mp4');
  if (range.status === 206)
    reply.code(206).header('content-range', `bytes ${range.start}-${range.end}/${file.size}`);
  reply.header('content-length', String(range.end - range.start + 1));
  return reply.send(createReadStream(file.path, { start: range.start, end: range.end }));
}
