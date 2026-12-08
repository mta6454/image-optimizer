const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const archiver = require('archiver');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3210;
const DEFAULT_WIDTH = 1920;
const WEBP_MAX_DIM = 16383; // giới hạn kích thước tối đa của định dạng WebP

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB / ảnh
});

// Kết quả giữ trong RAM để tải lại / nén ZIP (tự xoá sau 30 phút)
const results = new Map();
const TTL = 30 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [id, r] of results) if (now - r.createdAt > TTL) results.delete(id);
}, 60 * 1000).unref();

app.use(express.static(path.join(__dirname, 'public')));
// pdf.js (render PDF phía trình duyệt, không cần thư viện native)
app.use('/vendor/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'build')));

app.post('/api/optimize', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ code: 'no_file', error: 'Missing image file' });

    const quality = Math.min(100, Math.max(1, parseInt(req.body.quality, 10) || 80));
    // resizeMode: 'width' (giới hạn chiều rộng, mặc định 1920) | 'original' (giữ nguyên)
    const keepOriginal = req.body.resizeMode === 'original';
    const maxWidth = Math.min(WEBP_MAX_DIM, Math.max(1, parseInt(req.body.maxWidth, 10) || DEFAULT_WIDTH));
    const lossless = req.body.lossless === 'true';

    const input = req.file.buffer;
    const meta = await sharp(input).metadata();

    // rotate() = tự xoay theo EXIF; withoutEnlargement = không phóng to ảnh nhỏ;
    // chỉ truyền width => chiều cao tự scale theo tỉ lệ.
    let img = sharp(input, { animated: true }).rotate();
    if (keepOriginal) {
      // Giữ nguyên độ phân giải; chỉ thu nhỏ nếu vượt giới hạn kỹ thuật của WebP (16383px)
      img = img.resize({ width: WEBP_MAX_DIM, height: WEBP_MAX_DIM, fit: 'inside', withoutEnlargement: true });
    } else {
      img = img.resize({ width: maxWidth, withoutEnlargement: true });
    }
    const { data, info } = await img
      .webp({ quality, effort: 5, lossless, smartSubsample: true })
      .toBuffer({ resolveWithObject: true });

    const id = crypto.randomBytes(8).toString('hex');
    const baseName = path.parse(
      Buffer.from(req.file.originalname, 'latin1').toString('utf8')
    ).name;
    const name = `${baseName}.webp`;
    results.set(id, { name, data, createdAt: Date.now() });

    res.json({
      id,
      name,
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
  const r = results.get(req.params.id);
  if (!r) return res.status(404).send('Không tìm thấy (có thể đã hết hạn)');
  res.set({
    'Content-Type': 'image/webp',
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(r.name)}`,
  });
  res.send(r.data);
});

app.get('/api/zip', (req, res) => {
  const ids = String(req.query.ids || '').split(',').filter(Boolean);
  const items = ids.map((id) => results.get(id)).filter(Boolean);
  if (!items.length) return res.status(404).send('Không có file');

  res.set({
    'Content-Type': 'application/zip',
    'Content-Disposition': 'attachment; filename="webp-images.zip"',
  });
  const zip = archiver('zip', { zlib: { level: 0 } }); // webp đã nén sẵn
  zip.on('error', (e) => res.destroy(e));
  zip.pipe(res);

  const used = new Set();
  for (const it of items) {
    let n = it.name, i = 1;
    while (used.has(n)) n = it.name.replace(/\.webp$/, `-${i++}.webp`);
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
  start().then(({ port }) => console.log(`WebP Optimizer chạy tại http://localhost:${port}`));
}
