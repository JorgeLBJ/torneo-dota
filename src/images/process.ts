import sharp, { type Sharp } from 'sharp';
import { fail, ok, type Checked } from '../checked.js';

// Turns an uploaded picture into the two WebP files the site serves for a team emblem.

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_SIDE = 8000;
/** Decoded size guard: 25 megapixels is a 6000x4000 camera photo, and stays safe inside a 256 MB container. */
export const MAX_IMAGE_PIXELS = 25_000_000;
// One image at a time and no operation cache: the container has little memory and uploads are rare.
sharp.concurrency(1);
sharp.cache(false);

const ALLOWED = new Set(['jpeg', 'png', 'webp']);

/** The avatar slot is 16:9: one file for normal screens, one at twice the size for dense ones. */
const SIZES = { x1: { width: 512, height: 288 }, x2: { width: 1024, height: 576 } } as const;

/** Welcome banners are full-width pictures, so they may be bigger than an emblem. */
export const MAX_BANNER_BYTES = 10 * 1024 * 1024;
const BANNER_WIDTHS = { large: 1920, small: 1280 } as const;
const BANNER_INVALID = 'La imagen debe ser JPG, PNG o WebP de hasta 10 MB.';

const INVALID = 'La imagen debe ser JPG, PNG o WebP de hasta 5 MB.';
const TOO_BIG = `La imagen es demasiado grande: el máximo es ${MAX_IMAGE_SIDE} px por lado y 25 megapíxeles.`;

export interface ProcessedImage {
  x1: Buffer;
  x2: Buffer;
}

/**
 * Validates by decoding (the file name and the declared type are never trusted), then auto-orients, crops to
 * cover, drops all metadata and encodes WebP. The pixel limit stops decompression bombs before they are decoded.
 */
export async function processTeamImage(input: Uint8Array): Promise<Checked<ProcessedImage>> {
  if (input.byteLength === 0 || input.byteLength > MAX_IMAGE_BYTES) return fail(INVALID);
  const open = () => sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'error' });
  try {
    const meta = await open().metadata();
    if (!meta.format || !ALLOWED.has(meta.format)) return fail(INVALID);
    if ((meta.width ?? 0) > MAX_IMAGE_SIDE || (meta.height ?? 0) > MAX_IMAGE_SIDE) return fail(TOO_BIG);
    if (meta.pages && meta.pages > 1) return fail(INVALID); // animated

    // Decode the upload once: orient, crop to cover at the larger size, keep that lossless...
    const master = await open()
      .rotate() // apply the EXIF orientation
      .resize(SIZES.x2.width, SIZES.x2.height, { fit: 'cover', position: 'centre' })
      .png({ compressionLevel: 0 })
      .toBuffer();
    // ...and encode both sizes from it (sharp writes no metadata unless asked).
    const webp = { quality: 82, alphaQuality: 90, effort: 5 } as const; // transparency (logos) is preserved
    const x2 = await sharp(master).webp(webp).toBuffer();
    const x1 = await sharp(master).resize(SIZES.x1.width, SIZES.x1.height).webp(webp).toBuffer();
    return ok({ x1, x2 });
  } catch (error) {
    // Pixel-limit errors are the bomb guard; anything else means the bytes did not decode as an image.
    return fail(/pixel limit/i.test((error as Error).message) ? TOO_BIG : INVALID);
  }
}

export interface BannerVariant {
  bytes: Buffer;
  width: number;
  height: number;
}

export interface ProcessedBanner {
  /** At most 1920 px wide. */
  large: BannerVariant;
  /** At most 1280 px wide (the same file size class as `large` when the upload was smaller: never enlarged). */
  small: BannerVariant;
}

/**
 * Same safety as `processTeamImage` (decode to validate, pixel and side guards, orientation, no metadata) but for
 * a banner: no crop, the aspect ratio is kept, and the two WebP files are at most 1920 and 1280 px wide.
 */
export async function processBannerImage(input: Uint8Array): Promise<Checked<ProcessedBanner>> {
  if (input.byteLength === 0 || input.byteLength > MAX_BANNER_BYTES) return fail(BANNER_INVALID);
  const open = () => sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'error' });
  try {
    const meta = await open().metadata();
    if (!meta.format || !ALLOWED.has(meta.format)) return fail(BANNER_INVALID);
    if ((meta.width ?? 0) > MAX_IMAGE_SIDE || (meta.height ?? 0) > MAX_IMAGE_SIDE) return fail(TOO_BIG);
    if (meta.pages && meta.pages > 1) return fail(BANNER_INVALID); // animated

    // Decode once, orient and shrink to the larger size, keep that lossless, and encode both widths from it.
    const master = await open()
      .rotate()
      .resize({ width: BANNER_WIDTHS.large, withoutEnlargement: true })
      .png({ compressionLevel: 0 })
      .toBuffer();
    const webp = { quality: 82, alphaQuality: 90, effort: 5 } as const;
    const encode = async (pipeline: Sharp): Promise<BannerVariant> => {
      const { data, info } = await pipeline.webp(webp).toBuffer({ resolveWithObject: true });
      return { bytes: data, width: info.width, height: info.height };
    };
    const large = await encode(sharp(master));
    const small = await encode(sharp(master).resize({ width: BANNER_WIDTHS.small, withoutEnlargement: true }));
    return ok({ large, small });
  } catch (error) {
    return fail(/pixel limit/i.test((error as Error).message) ? TOO_BIG : BANNER_INVALID);
  }
}

/** Payment screenshots and the organizer's QR: phone pictures, so they may be bigger than an emblem. */
export const MAX_PAYMENT_IMAGE_BYTES = 8 * 1024 * 1024;
const PROOF_INVALID = 'Ese archivo no se puede adjuntar. Sube una imagen JPG, PNG o WebP de hasta 8 MB.';
const QR_INVALID = 'Ese archivo no sirve. Sube una imagen JPG, PNG o WebP de hasta 8 MB.';

/** Same safety as `processTeamImage`, whole picture and one file: nothing is cropped, transparency becomes white. */
async function processPaymentImage(input: Uint8Array, side: number, lossless: boolean, invalid: string, empty: string): Promise<Checked<Buffer>> {
  if (input.byteLength === 0) return fail(empty);
  if (input.byteLength > MAX_PAYMENT_IMAGE_BYTES) return fail(invalid);
  const open = () => sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'error' });
  try {
    const meta = await open().metadata();
    if (!meta.format || !ALLOWED.has(meta.format) || (meta.pages ?? 1) > 1) return fail(invalid);
    if ((meta.width ?? 0) > MAX_IMAGE_SIDE || (meta.height ?? 0) > MAX_IMAGE_SIDE) return fail(TOO_BIG);
    const image = await open()
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
      .webp(lossless ? { lossless: true } : { quality: 80, effort: 4 })
      .toBuffer();
    return ok(image);
  } catch (error) {
    return fail(/pixel limit/i.test((error as Error).message) ? TOO_BIG : invalid);
  }
}

/** A payment screenshot, tall enough to read its operation number. */
export const processProofImage = (input: Uint8Array): Promise<Checked<Buffer>> => processPaymentImage(input, 2000, false, PROOF_INVALID, 'El archivo está vacío. Elige otra captura.');

/** A QR keeps every module exact: lossless, and large enough to scan from another screen. */
export const processQrImage = (input: Uint8Array): Promise<Checked<Buffer>> => processPaymentImage(input, 1200, true, QR_INVALID, 'El archivo está vacío. Elige otra imagen.');
