import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIPv4 } from 'node:net';

const maxBytes = 8 * 1024 * 1024;
const mimeExtensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const;

// IPv4-only, public unicast. Pin this address for the TLS connection so a second
// DNS lookup cannot redirect a request into the private network.
export function isPublicImageAddress(address: string) {
  if (!isIPv4(address)) return false;
  const [a = 0, b = 0, c = 0] = address.split('.').map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

export function originalImageUrl(source: string) {
  const url = new URL(source);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443') ||
    url.hostname.endsWith('.') ||
    !url.hostname.includes('.') ||
    isIPv4(url.hostname) ||
    url.hostname.includes(':')
  )
    throw Error('Original image source must be a public HTTPS hostname.');
  return url;
}

type Download = { bytes: Buffer; mime: keyof typeof mimeExtensions; ext: string; sourceUrl: string };
async function retrieve(source: string, signal: AbortSignal, redirects = 0): Promise<Download> {
  const url = originalImageUrl(source);
  signal.throwIfAborted();
  const addresses = await lookup(url.hostname, { family: 4, all: true });
  signal.throwIfAborted();
  if (!addresses.length || addresses.some((a) => !isPublicImageAddress(a.address)))
    throw Error('Original image source resolved to a non-public address.');
  const address = addresses[0]!.address;
  const result = await new Promise<Download | string>((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'GET',
        family: 4,
        autoSelectFamily: false,
        agent: false,
        signal,
        lookup: (_hostname, _options, callback) => callback(null, address, 4),
        headers: { accept: 'image/jpeg,image/png,image/webp', 'accept-encoding': 'identity' },
      },
      (res) => {
        const code = res.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
          res.destroy();
          resolve(res.headers.location);
          return;
        }
        const mime = res.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
        if (
          code !== 200 ||
          !mime ||
          !Object.hasOwn(mimeExtensions, mime) ||
          Number(res.headers['content-length'] ?? 0) > maxBytes ||
          (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')
        ) {
          res.destroy();
          reject(Error('Source did not return a supported original image within the size limit.'));
          return;
        }
        const chunks: Buffer[] = [];
        let length = 0;
        res.on('data', (chunk: Buffer) => {
          length += chunk.length;
          if (length > maxBytes) {
            reject(Error('Original image exceeds 8 MiB.'));
            res.destroy();
          } else chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('aborted', () => reject(Error('Original image response interrupted.')));
        res.on('end', () => {
          const imageMime = mime as keyof typeof mimeExtensions;
          resolve({
            bytes: Buffer.concat(chunks),
            mime: imageMime,
            ext: mimeExtensions[imageMime],
            sourceUrl: url.href,
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
  if (typeof result !== 'string') return result;
  if (redirects >= 3) throw Error('Too many original image redirects.');
  return retrieve(new URL(result, url).href, signal, redirects + 1);
}

// Source pages that return HTML are not product photos. Try the next explicitly
// supplied source; do not scrape arbitrary HTML or guess a substitute SKU.
export async function downloadOriginalImage(sources: string[]): Promise<Download> {
  const signal = AbortSignal.timeout(18000);
  for (const source of sources) {
    try {
      const image = await retrieve(source, signal);
      const b = image.bytes;
      const valid =
        image.ext === 'png'
          ? b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : image.ext === 'jpg'
            ? b[0] === 255 && b[1] === 216 && b[2] === 255
            : b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
      if (valid) return image;
    } catch {
      if (signal.aborted) break;
    }
  }
  throw Error(
    'No supplied source returned a valid public JPEG, PNG or WebP product photo. Supply a direct image URL and retry.',
  );
}
