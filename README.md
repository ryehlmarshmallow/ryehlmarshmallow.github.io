# HSK 3.0 — Ôn từ vựng, danh sách và luyện viết

Trang web tĩnh để ôn từ vựng HSK 3.0 (cấp 1–3), xem danh sách từ và luyện viết chữ Hán theo thứ tự nét. Toàn bộ giao diện bằng tiếng Việt; dữ liệu từ vựng được chuyển từ sổ làm việc Excel sang JSON để phục vụ trang web.

## Chức năng

- **Ôn từ**: mỗi thẻ chỉ hiện một trong ba thông tin (hán tự, pinyin hoặc nghĩa). Sau khi nhấn “Hiện đáp án”, hai thông tin còn lại được mở. Người học chọn “Đã nhớ” hoặc “Chưa nhớ”; từ chưa nhớ được đưa về cuối hàng đợi để gặp lại trong cùng phiên.
- **Luyện viết**: dùng [Hanzi Writer](https://hanziwriter.org/) để luyện thứ tự nét. Có ba cách hiển thị: đầy đủ (hán tự, pinyin, nghĩa), chỉ nghĩa, hoặc chỉ pinyin. Với hai chế độ sau, hán tự được giấu để người học tự nhớ mặt chữ.
- **Danh sách từ**: xem toàn bộ từ của một cấp độ, một bài, hoặc cộng dồn từ bài 1 đến một bài bất kỳ. Danh sách nhóm theo bài, kèm hán tự, pinyin, nghĩa, ví dụ và trạng thái ghi nhớ; có ô tìm kiếm (không cần gõ dấu) và bộ lọc “Đã nhớ / Chưa nhớ”.
- **Phạm vi học**: chọn cấp độ HSK, rồi chọn toàn bộ bài, một bài cụ thể, hoặc cộng dồn từ bài 1 đến một bài bất kỳ. Phạm vi này áp dụng cho cả ba chế độ.
- **Xáo trộn**: thứ tự từ được xáo trộn mỗi khi bắt đầu phiên hoặc học lại.
- **Lưu tiến độ**: cấu hình gần nhất và trạng thái đã nhớ/chưa nhớ được lưu trong `localStorage` của trình duyệt. Không có máy chủ, không có tài khoản.

## Cấu trúc

```text
.
├── index.html                  # khung trang
├── assets/
│   ├── css/styles.css          # giao diện
│   ├── js/app.js               # logic ôn từ và luyện viết
│   └── favicon.svg
├── data/
│   └── hsk-vocabulary.json     # dữ liệu từ vựng đã chuyển đổi (được commit)
├── tools/
│   └── extract_vocabulary.py   # chuyển sổ làm việc Excel sang JSON
├── pyproject.toml
├── uv.lock
└── .nojekyll                   # tắt xử lý Jekyll của GitHub Pages
```

## Chạy cục bộ

Trang cần được phục vụ qua HTTP vì dữ liệu được tải bằng `fetch`. Mở trực tiếp bằng `file://` sẽ hiện hướng dẫn thay vì dữ liệu.

```bash
python3 -m http.server 8000
```

Sau đó mở `http://localhost:8000`.

## Cập nhật dữ liệu từ vựng

Sổ làm việc nguồn có tên `TỪ VỰNG HSK 3.0.xlsx` và không được commit vào kho lưu trữ (đã có trong `.gitignore`). Ba trang tính được đọc là `HSK1 3.0`, `HSK2 3.0`, `HSK3 3.0`.

```bash
uv sync
uv run python tools/extract_vocabulary.py
```

Lệnh trên ghi đè `data/hsk-vocabulary.json`. Có thể chỉ định tệp khác:

```bash
uv run python tools/extract_vocabulary.py \
  --input "TỪ VỰNG HSK 3.0.xlsx" \
  --output data/hsk-vocabulary.json
```

Bộ chuyển đổi tự nhận diện cột theo tên tiêu đề, chuẩn hóa khoảng trắng, tách bài học, và tạo trường `writing` chỉ gồm các chữ Hán cần luyện viết. Script kiểm tra tính liên tục của số bài, mã từ duy nhất, và sự tồn tại của các trường bắt buộc trước khi ghi tệp.

Số liệu hiện tại:

| Cấp độ | Số từ | Số bài |
| --- | ---: | ---: |
| HSK 1 | 317 | 15 |
| HSK 2 | 204 | 15 |
| HSK 3 | 490 | 18 |
| **Tổng** | **1.011** | **48** |

## Triển khai GitHub Pages

Kho lưu trữ đích là một trang người dùng (`ryehlmarshmallow.github.io`), vì vậy trang được xuất bản từ nhánh `main` ở thư mục gốc. Sau khi đẩy mã nguồn:

```bash
git push origin main
```

Trong phần **Settings → Pages** của kho lưu trữ, chọn **Deploy from a branch**, nhánh `main`, thư mục `/ (root)`. Tệp `.nojekyll` đã được thêm để GitHub Pages phục vụ tài nguyên tĩnh trực tiếp.

## Ghi chú kỹ thuật

- Hanzi Writer được tải từ jsDelivr (phiên bản 3.7.3), dữ liệu nét chữ từ gói `hanzi-writer-data@2.0.1`. Cần kết nối mạng khi luyện viết.
- Phông chữ dùng Google Fonts (`Be Vietnam Pro`, `Noto Serif`, `Noto Serif SC`); nếu không tải được, trình duyệt sẽ dùng phông dự phòng.
- Khóa lưu trữ: `hsk3.settings.v1` cho cấu hình và `hsk3.progress.v1` cho tiến độ.
- Phím tắt trong chế độ ôn từ: phím cách (`Space`) để hiện đáp án, `1` để chọn “Chưa nhớ”, `2` để chọn “Đã nhớ”.
