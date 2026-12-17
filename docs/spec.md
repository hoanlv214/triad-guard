# Price Guard trên Stellar: spec một trang

**Ngày:** 2026-12-17 · **Hạn nộp:** 29/12 20:00 UTC · **Mục tiêu nộp:** 28/12

## Vấn đề

App lending đọc một oracle sẽ sai theo oracle đó: giá cũ hoặc bị đẩy lệch dẫn tới vay quá mức hay thanh lý oan.

## Sản phẩm

1. Contract `price_guard`: trả một giá đáng tin, hoặc trả lỗi.
2. Vault lending mẫu, có hai chế độ: đọc một oracle và đọc qua guard.
3. Oracle giả và script tấn công.
4. Một trang web hiển thị giá từng nguồn, lý do bị loại, kết quả tấn công.

## Quy tắc của guard

1. Đọc từng nguồn bằng `try_` call. Nguồn lỗi bị coi là không có.
2. Chuẩn hóa về 14 decimals (Reflector 14, RedStone 8, Chainlink 18). RedStone trả timestamp mili giây.
3. Loại giá `<= 0`, timestamp ở tương lai, hoặc cũ hơn `max_age` **của riêng nguồn đó**.
4. Còn dưới 2 nguồn thì từ chối.
5. Lấy median; loại nguồn lệch median quá `max_deviation_bps`; còn dưới 2 thì từ chối. Với đúng 2 nguồn lệch nhau quá ngưỡng thì từ chối.
6. Trả median của các nguồn còn lại, kèm timestamp cũ nhất.

Tham số khởi điểm (tạm, chỉnh theo số đo): `max_age` Reflector 900 s, Chainlink và RedStone 3600 s; `max_deviation_bps` 200.

`max_age` rộng làm guard yếu đi. README phải giải thích từng con số.

## Số đo đầu tiên (BTC/USD, testnet, một lần đo)

| Nguồn | Giá | Tuổi |
| --- | --- | --- |
| Reflector | 44.826,10 | 283 s |
| Chainlink | 44.777,42 | 961 s |
| RedStone | 44.884,11 | 1195 s |

Một lần đo chưa cho biết nhịp cập nhật. Ghi log mỗi phút trong ít nhất 24 giờ từ tối nay.

## Khác biệt

`BriefFactory/stellar-price-guard` đã mô tả median từ cùng ba oracle. Phần cần làm hơn: vault cho thấy thiệt hại có và không có guard, bộ tấn công lặp lại được, tham số có số đo.

## Kịch bản tấn công (oracle giả)

Giá cũ · một nguồn bị đẩy lệch · hai nguồn chết · sai decimals · timestamp tương lai · **hai nguồn cùng bị đẩy** (guard không chặn được, ghi rõ là giới hạn).

## Lịch

| Ngày | Việc |
| --- | --- |
| 17–18 | Logger chạy; contract đọc 3 oracle trên testnet |
| 19–20 | Đủ quy tắc, unit test |
| 21–22 | Vault mẫu, oracle giả |
| 23–24 | Script tấn công, deploy, evidence |
| 25–26 | Web |
| 27 | README, clone sạch |
| 28 | Video, nộp |

## Ngoài phạm vi

TWAP, nhiều tài sản hơn BTC và XLM, mainnet, governance.
