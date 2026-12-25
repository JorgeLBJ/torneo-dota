import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { parseBody } from 'hono/utils/body';
import type { Body } from '../admin/form.js';
import type { Checked } from '../checked.js';
import { createTurns } from './turns.js';

// Reading a form with a picture takes several times its size in memory, and the container has 256 MB: a few big
// screenshots together would end the whole site. So they arrive together, up to a limit, but are read one by one.

/** One payment picture of up to 8 MB (a screenshot or the organizer's QR) plus the multipart envelope. */
export const MAX_PAYMENT_UPLOAD_BYTES = 9 * 1024 * 1024;
/** Twelve 7.9 MB screenshots sent at once peak at about 170 MB with this limit, and end the process without it. */
const arriving = createTurns(24 * 1024 * 1024);
/** Too small to matter in memory (no picture, or a light one): it takes no turn to arrive. */
const SMALL_BYTES = 512 * 1024;
/** How long an upload may bring nothing: a phone that lost its signal holds its turn to arrive no longer than this. */
export const MAX_PAUSE_MS = 20_000;
/** Taken once the whole form is here, so it never waits for an upload. */
const reading = createTurns(1);

export interface SentPicture {
  fileName: string;
  /** The picture ready to be stored, why it cannot be used, or `refused` when `accept` said no. */
  image: Checked<Buffer> | 'refused';
}

export interface PictureForm {
  body: Body;
  picture: SentPicture | null;
}

/** The whole body, unless it stops coming: then the connection is dropped, as the lost signal would have done. */
async function receive(request: Request): Promise<Uint8Array<ArrayBuffer>> {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  while (reader) {
    let pause: NodeJS.Timeout | undefined;
    const stopped = new Promise<'stopped'>((done) => (pause = setTimeout(() => done('stopped'), MAX_PAUSE_MS)));
    const next = await Promise.race([reader.read(), stopped]).finally(() => clearTimeout(pause));
    if (next === 'stopped') {
      reader.cancel().catch(() => {});
      throw new HTTPException(408, { message: 'El envío se cortó. Vuelve a intentarlo.' });
    }
    if (next.done) break;
    chunks.push(next.value);
  }
  return Buffer.concat(chunks);
}

/** Reads a form whose `field` may carry a picture. `accept` is asked before spending any work on it. */
export async function readPictureForm(
  c: Context,
  field: string,
  process: (input: Uint8Array) => Promise<Checked<Buffer>>,
  accept: () => boolean = () => true,
): Promise<PictureForm> {
  // Without a length it may be as big as they come.
  const size = Number(c.req.header('content-length')) || MAX_PAYMENT_UPLOAD_BYTES;
  const read = async (): Promise<PictureForm> => {
    const bytes = await receive(c.req.raw);
    return reading.run(1, async () => {
      const body = (await parseBody(new Request(c.req.raw.url, { method: 'POST', headers: { 'content-type': c.req.header('content-type') ?? '' }, body: bytes }), { all: true })) as Body;
      const file = [body[field]].flat()[0];
      delete body[field];
      // Without a choice, browsers send a file with neither name nor content.
      if (!(file instanceof File) || (file.size === 0 && file.name === '')) return { body, picture: null };
      return { body, picture: { fileName: file.name, image: accept() ? await process(new Uint8Array(await file.arrayBuffer())) : 'refused' } };
    });
  };
  return size <= SMALL_BYTES ? read() : arriving.run(size, read);
}
