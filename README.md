# Image Optimizer

Tối ưu ảnh sang WebP (mặc định) / JPG / PNG / AVIF, chiều rộng tối đa 1920px (chiều cao tự scale), chạy hoàn toàn local.

## Chạy khi phát triển
```bash
npm install
npm start        # web tại http://localhost:3210
npm run app      # mở dạng app desktop (Electron)
```

## Đóng gói
| Lệnh | Kết quả (thư mục `dist/`) |
|---|---|
| `npm run dist:mac` | `.dmg` cho Mac Apple Silicon |
| `npm run dist:mac-x64` | `.dmg` cho Mac Intel (cần `npm i --no-save --force --os=darwin --cpu=x64 sharp` trước) |
| `npm run dist:win` | `.exe` cài đặt + portable (nên chạy trên Windows) |

Hoặc đẩy lên GitHub rồi chạy workflow **Build desktop apps** (Actions) để build cả 3 bản; tải file ở mục Artifacts.

## Lưu ý
- App chưa ký (code signing). Mac: chuột phải app → Open lần đầu. Windows: SmartScreen → More info → Run anyway.
