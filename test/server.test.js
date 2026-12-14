'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { after, before, test } = require('node:test');
const sharp = require('sharp');

// Giữ cache nhỏ để kiểm tra cơ chế loại bỏ mà không dùng nhiều RAM trong CI.
process.env.RESULTS_MAX_BYTES = '7000';
const { start } = require('../server');

let server;
let baseUrl;

before(async () => {
  const started = await start(0);
  server = started.server;
  baseUrl = `http://127.0.0.1:${started.port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

async function optimize(input, name = 'image.jpg', fields = {}) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, String(value));
  body.append('image', new Blob([input], { type: 'image/jpeg' }), name);
  const response = await fetch(`${baseUrl}/api/optimize`, { method: 'POST', body });
  let json = {};
  try { json = await response.json(); } catch (error) {}
  return { response, json };
}

async function solidJpeg(width, height, color = '#c33', orientation) {
  let image = sharp({ create: { width, height, channels: 3, background: color } }).jpeg();
  if (orientation) image = image.withMetadata({ orientation });
  return image.toBuffer();
}

test('sets browser security headers and accepts only loopback hosts', async () => {
  const home = await fetch(`${baseUrl}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(home.headers.get('x-frame-options'), 'DENY');
  assert.equal(home.headers.get('x-powered-by'), null);

  const target = new URL(baseUrl);
  const forbidden = await new Promise((resolve, reject) => {
    const request = http.request({
      hostname: target.hostname,
      port: target.port,
      path: '/',
      headers: { Host: 'evil.example' },
    }, (response) => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks) }));
    });
    request.on('error', reject);
    request.end();
  });
  assert.equal(forbidden.status, 403);
  assert.equal(JSON.parse(forbidden.body).code, 'forbidden_host');
});

test('rejects cross-origin API requests', async () => {
  const forbidden = await fetch(`${baseUrl}/api/zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ ids: ['0000000000000000'] }),
  });
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).code, 'forbidden_origin');

  const sameOrigin = await fetch(`${baseUrl}/api/zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({ ids: ['bad-id'] }),
  });
  assert.equal(sameOrigin.status, 400);
});

test('resizes a large image and serves the WebP result', async () => {
  const input = await solidJpeg(3000, 2000);
  const { response, json } = await optimize(input, 'large.jpg', { maxWidth: 1920 });

  assert.equal(response.status, 200, JSON.stringify(json));
  assert.equal(json.format, 'webp');
  assert.equal(json.originalWidth, 3000);
  assert.equal(json.originalHeight, 2000);
  assert.equal(json.width, 1920);
  assert.equal(json.height, 1280);

  const download = await fetch(`${baseUrl}${json.url}`);
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-type'), /^image\/webp/);
  const metadata = await sharp(Buffer.from(await download.arrayBuffer())).metadata();
  assert.equal(metadata.width, 1920);
  assert.equal(metadata.height, 1280);
});

test('applies EXIF orientation before reporting output dimensions', async () => {
  const input = await solidJpeg(80, 40, '#36c', 6);
  const { response, json } = await optimize(input, 'rotated.jpg', { resizeMode: 'original' });

  assert.equal(response.status, 200, JSON.stringify(json));
  assert.equal(json.originalWidth, 40);
  assert.equal(json.originalHeight, 80);
  assert.equal(json.width, 40);
  assert.equal(json.height, 80);
});

test('creates each supported output format', async (t) => {
  const input = await solidJpeg(64, 32, '#3a6');
  const formats = {
    webp: 'image/webp',
    jpeg: 'image/jpeg',
    png: 'image/png',
    avif: 'image/avif',
  };

  for (const [format, mime] of Object.entries(formats)) {
    await t.test(format, async () => {
      const { response, json } = await optimize(input, `small-${format}.jpg`, { format });
      assert.equal(response.status, 200, JSON.stringify(json));
      assert.equal(json.format, format);
      const download = await fetch(`${baseUrl}${json.url}`);
      assert.equal(download.status, 200);
      assert.match(download.headers.get('content-type'), new RegExp(`^${mime.replace('/', '\\/')}`));
    });
  }
});

test('creates ZIP files through POST and rejects missing results', async () => {
  const input = await solidJpeg(32, 32, '#fc3');
  const { json } = await optimize(input, 'zip.jpg');

  const zipResponse = await fetch(`${baseUrl}/api/zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [json.id, json.id] }),
  });
  const zip = Buffer.from(await zipResponse.arrayBuffer());
  assert.equal(zipResponse.status, 200);
  assert.match(zipResponse.headers.get('content-type'), /^application\/zip/);
  assert.equal(zip.subarray(0, 2).toString(), 'PK');

  const missingId = '0000000000000000';
  const expiredResponse = await fetch(`${baseUrl}/api/zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [json.id, missingId] }),
  });
  const expired = await expiredResponse.json();
  assert.equal(expiredResponse.status, 410);
  assert.equal(expired.code, 'results_expired');
  assert.deepEqual(expired.missingIds, [missingId]);
});

test('handles two optimization requests concurrently', async () => {
  const input = await solidJpeg(128, 96, '#936');
  const [first, second] = await Promise.all([
    optimize(input, 'parallel-1.jpg'),
    optimize(input, 'parallel-2.jpg'),
  ]);
  assert.equal(first.response.status, 200, JSON.stringify(first.json));
  assert.equal(second.response.status, 200, JSON.stringify(second.json));
});

test('evicts the oldest cached result before exceeding the byte limit', async () => {
  const pixels = crypto.randomBytes(64 * 64 * 3);
  const input = await sharp(pixels, { raw: { width: 64, height: 64, channels: 3 } }).jpeg({ quality: 100 }).toBuffer();
  const first = await optimize(input, 'first.jpg');
  const second = await optimize(input, 'second.jpg');

  assert.equal(first.response.status, 200, JSON.stringify(first.json));
  assert.equal(second.response.status, 200, JSON.stringify(second.json));
  assert.ok(first.json.newSize + second.json.newSize > 7000, 'fixtures must exceed the cache limit together');
  assert.equal((await fetch(`${baseUrl}${first.json.url}`)).status, 404);
  assert.equal((await fetch(`${baseUrl}${second.json.url}`)).status, 200);
});

test('rejects one result that is larger than the entire cache', async () => {
  const pixels = crypto.randomBytes(256 * 256 * 3);
  const input = await sharp(pixels, { raw: { width: 256, height: 256, channels: 3 } }).jpeg({ quality: 100 }).toBuffer();
  const { response, json } = await optimize(input, 'too-large.jpg', { format: 'png', resizeMode: 'original' });

  assert.equal(response.status, 413, JSON.stringify(json));
  assert.equal(json.code, 'result_too_large');
});
