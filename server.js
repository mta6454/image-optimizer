const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const { ZipArchive } = require('archiver');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3210;
const DEFAULT_WIDTH = 1920;
const MAX_DIM = 16383; // giới hạn an toàn cho mọi định dạng (WebP tối đa 16383px)
const DEFAULT_RESULTS_MAX_BYTES = 500 * 1024 * 1024;
const configuredResultsMaxBytes = Number.parseInt(process.env.RESULTS_MAX_BYTES, 10);
const RESULTS_MAX_BYTES = Number.isSafeInteger(configuredResultsMaxBytes) && configuredResultsMaxBytes > 0
  ? configuredResultsMaxBytes
  : DEFAULT_RESULTS_MAX_BYTES;

// Định dạng đầu ra được hỗ trợ
const FORMATS = {
  webp: { ext: 'webp', mime: 'image/webp' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  png: { ext: 'png', mime: 'image/png' },
  avif: { ext: 'avif', mime: 'image/avif' },
};

const app = express();
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });

  const hostname = String(req.hostname || '').toLowerCase();
  if (!LOOPBACK_HOSTS.has(hostname)) {
    return res.status(403).json({ code: 'forbidden_host', error: 'Only loopback hosts are allowed' });
  }

  if (req.path.startsWith('/api/')) {
    const origin = req.get('origin');
    if (origin) {
      try {
        const parsed = new URL(origin);
        if (parsed.protocol !== 'http:' || parsed.host.toLowerCase() !== String(req.get('host')).toLowerCase()) {
          return res.status(403).json({ code: 'forbidden_origin', error: 'Cross-origin API requests are not allowed' });
        }
      } catch (error) {
        return res.status(403).json({ code: 'forbidden_origin', error: 'Cross-origin API requests are not allowed' });
      }
    }

    const fetchSite = req.get('sec-fetch-site');
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return res.status(403).json({ code: 'forbidden_origin', error: 'Cross-origin API requests are not allowed' });
    }
  }
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB / ảnh
});

// Kết quả giữ trong RAM để tải lại / nén ZIP. Giới hạn tổng dung lượng và tự xoá sau 30 phút.
const results = new Map();
const TTL = 30 * 60 * 1000;
let resultsBytes = 0;

function deleteResult(id) {
  const result = results.get(id);
  if (!result) return false;
  resultsBytes -= result.data.length;
  results.delete(id);
  return true;
}

function pruneExpiredResults(now = Date.now()) {
  for (const [id, result] of results) {
    if (now - result.createdAt > TTL) deleteResult(id);
  }
}

function cacheResult(id, result) {
  pruneExpiredResults();
  if (result.data.length > RESULTS_MAX_BYTES) return false;
  deleteResult(id); // phòng trường hợp rất hiếm ID ngẫu nhiên bị trùng

  // Map giữ thứ tự thêm; xoá kết quả cũ nhất trước khi vượt giới hạn RAM.
  for (const oldestId of results.keys()) {
    if (resultsBytes + result.data.length <= RESULTS_MAX_BYTES) break;
    deleteResult(oldestId);
  }

  results.set(id, result);
  resultsBytes += result.data.length;
  return true;
}

setInterval(pruneExpiredResults, 60 * 1000).unref();

app.use(express.static(path.join(__dirname, 'public')));
// pdf.js (render PDF phía trình duyệt, không cần thư viện native)
app.use('/vendor/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'build')));

app.post('/api/optimize', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ code: 'no_file', error: 'Missing image file' });

    const quality = Math.min(100, Math.max(1, parseInt(req.body.quality, 10) || 100));
    // resizeMode: 'width' (giới hạn chiều rộng, mặc định 1920) | 'original' (giữ nguyên)
    const keepOriginal = req.body.resizeMode === 'original';
    const maxWidth = Math.min(MAX_DIM, Math.max(1, parseInt(req.body.maxWidth, 10) || DEFAULT_WIDTH));
    const lossless = req.body.lossless === 'true';
    const format = FORMATS[req.body.format] ? req.body.format : 'webp';
    const fmtInfo = FORMATS[format];

    const input = req.file.buffer;
    const meta = await sharp(input).metadata();

    // rotate() = tự xoay theo EXIF; withoutEnlargement = không phóng to ảnh nhỏ;
    // chỉ truyền width => chiều cao tự scale theo tỉ lệ.
    let img = sharp(input, { animated: format === 'webp' }).rotate();
    // JPEG không có kênh trong suốt: nền trong suốt -> trắng
    if (format === 'jpeg') img = img.flatten({ background: '#ffffff' });
    if (keepOriginal) {
      // Giữ nguyên độ phân giải; chỉ thu nhỏ nếu vượt giới hạn kỹ thuật của WebP (16383px)
      img = img.resize({ width: MAX_DIM, height: MAX_DIM, fit: 'inside', withoutEnlargement: true });
    } else {
      img = img.resize({ width: maxWidth, withoutEnlargement: true });
    }
    if (format === 'webp') img = img.webp({ quality, effort: 5, lossless, smartSubsample: true });
    else if (format === 'jpeg') img = img.jpeg({ quality, mozjpeg: true });
    else if (format === 'avif') img = img.avif({ quality, effort: 4, lossless });
    else img = img.png(lossless ? { compressionLevel: 9 } : { compressionLevel: 9, palette: true, quality });
    const { data, info } = await img.toBuffer({ resolveWithObject: true });
    // Nếu renderer đã huỷ request, không giữ lại kết quả mồ côi trong cache.
    if (req.aborted || res.destroyed) return;

    const id = crypto.randomBytes(8).toString('hex');
    const baseName = path.parse(
      Buffer.from(req.file.originalname, 'latin1').toString('utf8')
    ).name;
    const name = `${baseName}.${fmtInfo.ext}`;
    const cached = cacheResult(id, { name, data, mime: fmtInfo.mime, createdAt: Date.now() });
    if (!cached) {
      return res.status(413).json({
        code: 'result_too_large',
        error: 'Optimized image exceeds the result cache limit',
      });
    }

    res.json({
      id,
      name,
      format,
      originalSize: input.length,
      newSize: data.length,
      // EXIF orientation 5-8 = ảnh chụp dọc, hoán đổi rộng/cao cho đúng chiều hiển thị
      originalWidth: meta.orientation >= 5 ? meta.height : meta.width,
      originalHeight: meta.orientation >= 5 ? meta.width : meta.height,
      width: info.width,
      height: info.height,
      url: `/api/download/${id}`,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ code: 'process_failed', error: err.message });
  }
});

app.get('/api/download/:id', (req, res) => {
  pruneExpiredResults();
  const r = results.get(req.params.id);
  if (!r) return res.status(404).send('Không tìm thấy (có thể đã hết hạn)');
  res.set({
    'Content-Type': r.mime,
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(r.name)}`,
  });
  res.send(r.data);
});

app.post('/api/zip', express.json({ limit: '1mb' }), (req, res) => {
  const ids = req.body && req.body.ids;
  if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id))) {
    return res.status(400).json({ code: 'invalid_ids', error: 'ids must be a non-empty array of result IDs' });
  }

  pruneExpiredResults();
  const missingIds = [...new Set(ids.filter((id) => !results.has(id)))];
  if (missingIds.length) {
    return res.status(410).json({
      code: 'results_expired',
      error: 'One or more results are no longer available',
      missingIds,
    });
  }
  const items = ids.map((id) => results.get(id));

  res.set({
    'Content-Type': 'application/zip',
    'Content-Disposition': 'attachment; filename="images.zip"',
  });
  const zip = new ZipArchive({ zlib: { level: 0 } }); // ảnh đã nén sẵn
  zip.on('error', (e) => res.destroy(e));
  zip.pipe(res);

  const used = new Set();
  for (const it of items) {
    let n = it.name, i = 1;
    while (used.has(n)) n = it.name.replace(/(\.[a-z0-9]+)$/i, `-${i++}$1`);
    used.add(n);
    zip.append(it.data, { name: n });
  }
  zip.finalize();
});

// Trả về Promise<{ server, port }>. port = 0 => hệ điều hành tự chọn cổng trống.
function start(port = PORT) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
    server.on('error', reject);
  });
}

module.exports = { start };

// Chạy trực tiếp: `npm start`
if (require.main === module) {
  start().then(({ port }) => console.log(`Image Optimizer chạy tại http://localhost:${port}`));
}
