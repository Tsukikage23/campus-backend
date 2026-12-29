import sharp from 'sharp';
import { createWorker } from 'tesseract.js';

const english = require('@tesseract.js-data/eng');

export async function validateImage(bytes: Buffer, mime: string) {
  const image = sharp(bytes, { limitInputPixels: 8_000_000, failOn: 'warning' });
  const { format, pages } = await image.metadata();
  if (!['jpeg', 'png'].includes(format) || mime !== 'image/' + format || (pages ?? 1) !== 1) {
    throw new Error('Invalid flyer format');
  }
  // Decode fully, discard metadata and normalize before sending to OCR.
  return image.rotate().resize({ width: 2200, height: 2200, fit: 'inside', withoutEnlargement: true })
    .greyscale().jpeg({ quality: 90 }).toBuffer();
}

export function extractEvent(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const field = (pattern: RegExp) => lines.find(line => pattern.test(line))?.replace(pattern, '') || null;
  return {
    title: field(/^(?:event|title)\s*[:-]\s*/i) ?? lines[0] ?? null,
    date: field(/^date\s*[:-]\s*/i) ?? text.match(/\b\d{1,4}[./-]\d{1,2}[./-]\d{2,4}\b/)?.[0] ?? null,
    time: field(/^time\s*[:-]\s*/i) ?? text.match(/\b\d{1,2}:\d{2}(?: *[ap]m)?\b/i)?.[0] ?? null,
    location: field(/^(?:venue|location)\s*[:-]\s*/i),
  };
}

export async function recognizeFlyer(image: Buffer) {
  const worker = await createWorker('eng', 1, { langPath: english.langPath, cacheMethod: 'none' });
  let timer: NodeJS.Timeout | undefined;
  try {
    const { data } = await Promise.race([
      worker.recognize(image),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('OCR timed out')), 45000);
      }),
    ]);
    const text = data.text.trim().slice(0, 16000);
    return { text, confidence: data.confidence, event: extractEvent(text) };
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
