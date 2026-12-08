// Tạo icon app từ SVG:  node scripts/make-icon.js
// Kết quả: build/icon.png (1024px, electron-builder tự sinh .icns/.ico) và public/favicon.png
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3b82f6"/>
      <stop offset="1" stop-color="#7c3aed"/>
    </linearGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity=".22"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <filter id="sh" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#1e1b4b" flood-opacity=".35"/>
    </filter>
  </defs>

  <!-- nền bo góc kiểu macOS -->
  <rect x="64" y="64" width="896" height="896" rx="200" fill="url(#bg)"/>
  <clipPath id="bgclip"><rect x="64" y="64" width="896" height="896" rx="200"/></clipPath>
  <rect x="64" y="64" width="896" height="500" fill="url(#shine)" clip-path="url(#bgclip)"/>

  <!-- khung ảnh -->
  <g filter="url(#sh)">
    <rect x="212" y="262" width="600" height="460" rx="56" fill="#fff"/>
  </g>
  <clipPath id="clip"><rect x="236" y="286" width="552" height="412" rx="38"/></clipPath>
  <g clip-path="url(#clip)">
    <rect x="236" y="286" width="552" height="412" fill="#dbeafe"/>
    <circle cx="640" cy="404" r="52" fill="#fbbf24"/>
    <path d="M236 698 L420 468 L540 610 L626 520 L788 698 Z" fill="#6366f1"/>
    <path d="M236 698 L350 566 L430 656 L520 698 Z" fill="#4f46e5"/>
  </g>

  <!-- mũi tên nén (thu nhỏ) ở góc phải dưới -->
  <g filter="url(#sh)">
    <circle cx="768" cy="740" r="118" fill="#10b981"/>
  </g>
  <g fill="none" stroke="#fff" stroke-width="30" stroke-linecap="round" stroke-linejoin="round">
    <path d="M768 686 V776"/>
    <path d="M726 738 L768 780 L810 738"/>
  </g>
</svg>`;

(async () => {
  const root = path.join(__dirname, '..');
  fs.mkdirSync(path.join(root, 'build'), { recursive: true });
  const buf = Buffer.from(svg);
  await sharp(buf).resize(1024, 1024).png().toFile(path.join(root, 'build', 'icon.png'));
  await sharp(buf).resize(256, 256).png().toFile(path.join(root, 'public', 'favicon.png'));
  console.log('Đã tạo build/icon.png và public/favicon.png');
})();
