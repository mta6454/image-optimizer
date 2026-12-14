# Image Optimizer

Tối ưu ảnh sang WebP (mặc định) / JPG / PNG / AVIF, chiều rộng tối đa 1920px (chiều cao tự scale), chạy hoàn toàn local.

## Chạy khi phát triển
```bash
npm install
npm start        # web tại http://localhost:3210
npm run app      # mở dạng app desktop (Electron)
```

## Kiểm tra
```bash
npm test          # regression test cho optimize/download/ZIP/cache
npm run audit:ci  # fail nếu dependency production có lỗi high/critical
```

## Đóng gói
| Lệnh | Kết quả (thư mục `dist/`) |
|---|---|
| `npm run dist:mac` | `.dmg` cho Mac Apple Silicon |
| `npm run dist:mac-x64` | `.dmg` cho Mac Intel (cần `npm i --no-save --force --os=darwin --cpu=x64 sharp` trước) |
| `npm run dist:win` | `.exe` cài đặt + portable (nên chạy trên Windows) |

Hoặc đẩy lên GitHub rồi chạy workflow **Build desktop apps** (Actions) để build cả 3 bản; tải file ở mục Artifacts.

## Lưu ý
- Mỗi ảnh tải lên tối đa 50MB. Kết quả được giữ tạm trong RAM tối đa 30 phút và tổng dung lượng cache mặc định tối đa 500 MiB; kết quả cũ nhất sẽ bị xoá trước khi vượt giới hạn.
- Có thể đổi giới hạn cache khi chạy web bằng biến môi trường `RESULTS_MAX_BYTES` (đơn vị byte).
- App chưa ký (code signing). Mac: chuột phải app → Open lần đầu. Windows: SmartScreen → More info → Run anyway.
