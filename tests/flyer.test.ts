import sharp from 'sharp';
import { expect, it } from 'vitest';
import { extractEvent, validateImage, recognizeFlyer } from '../src/services/flyer.js';

it('extracts labelled event information and handles empty images', () => {
  expect(extractEvent('Event: Demo\nVenue: Hall A\nDate: 10 May\nTime: 5 PM')).toEqual({
    title: 'Demo', location: 'Hall A', date: '10 May', time: '5 PM',
  });
  expect(extractEvent('').title).toBeNull();
});

it('reads an actual flyer offline and detects mismatched MIME types', async () => {
  const png = await sharp(Buffer.from(`<svg width="960" height="280" xmlns="http://www.w3.org/2000/svg">
    <rect width="960" height="280" fill="white"/>
    <text x="50" y="110" font-family="Arial" font-size="70">Campus Festival</text>
    <text x="50" y="210" font-family="Arial" font-size="60">Venue: Main Hall</text></svg>`)).png().toBuffer();
  await expect(validateImage(png, 'image/jpeg')).rejects.toThrow();
  const result = await recognizeFlyer(await validateImage(png, 'image/png'));
  expect(result.event.title).toMatch(/Campus Festival/i);
  expect(result.event.location).toMatch(/Main Hall/i);
}, 30000);
