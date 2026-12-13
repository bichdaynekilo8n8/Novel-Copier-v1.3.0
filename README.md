# Novel Copier · Chrome 109+ · Manifest V3

## Cài trên Windows

1. Giải nén `Novel-Copier-v1.3.0.zip`.
2. Mở `chrome://extensions`, bật **Chế độ dành cho nhà phát triển**, bấm **Tải tiện ích đã giải nén**.
3. Chọn đúng thư mục vừa giải nén có `manifest.json` nằm ngay trong đó (không chọn ZIP), rồi ghim tiện ích nếu muốn.

**Nâng cấp từ bản cũ:** chép đè nội dung vào đúng thư mục tiện ích đang dùng, rồi bấm **Tải lại** ở `chrome://extensions`. Không gỡ tiện ích nếu muốn giữ thư viện hiện có.

## Dùng

Mở một chương hoặc mục lục trên **ncode.syosetu.com**, bấm biểu tượng Novel Copier. Chọn có giữ lời mở đầu, lời kết và Furigana không rồi xem trước, sao chép hoặc lưu. Tùy chọn chỉ ảnh hưởng lần sao chép/lưu hiện tại; không sửa chương đã có. Bản giữ Furigana ghi dạng `漢字（かんじ）` trong văn bản. Bấm **Tập tiếp theo + sao chép** để mở đúng một chương kế tiếp và chép vào clipboard mà không cần mở lại popup; biểu tượng báo ✓ khi xong hoặc ! nếu không thể sao chép. Nút trước/sau chỉ mở trang, không sao chép. Các nút thao tác tay không khởi động phiên lưu tuần tự.

Bật **Tự lưu khi đọc** trong popup ở tab truyện cần lưu, rồi đọc và chuyển tập bằng các nút điều hướng của Syosetu. Tiện ích chỉ lưu trang đang hiển thị của bộ truyện đó trong tab đã bật. Chế độ mặc định không sửa clipboard; chỉ chọn **Tự sao chép** nếu bạn muốn chép chương mới đã lưu vào clipboard. Nút **Tạm dừng** ngừng tự lưu; bấm tiếp tục để bật lại. Chế độ không tự mở chương nào, và cần bật lại khi đóng tab hoặc khởi động lại Chrome.

Trong **Thư viện**, chọn bộ truyện rồi bấm **ZIP từng chương .md** để tải một tệp ZIP có một file Markdown UTF-8 cho mỗi chương đã lưu, xếp theo số chương gốc. Không sinh tệp giả cho chương chưa lưu. Bạn vẫn có thể tìm truyện hoặc chương, sửa/xóa, xuất TXT/Markdown/HTML hay sao lưu JSON. Khôi phục JSON gộp các chương chưa có, không ghi đè bản đã lưu hoặc sửa. Tiến độ hiển thị số chương đã lưu; chỉ hiện tổng khi trang cung cấp số liệu. Sao lưu JSON trước khi gỡ tiện ích. Với thư viện rất lớn, nếu không xuất được một tệp, hãy xuất từng chương hoặc từng truyện.

## Dữ liệu và quyền

Chỉ sao chép nội dung bạn có quyền dùng. Tiện ích đọc DOM trang đang hiển thị trong tab được chọn, không tải bằng API, không gửi nội dung ra ngoài và không đọc trang trả phí hoặc trang dùng DRM bằng cách vượt hạn chế. Nội dung nằm trong IndexedDB và cài đặt nằm trong bộ nhớ tiện ích của hồ sơ Chrome. Quyền `activeTab` cấp tạm thời khi bấm biểu tượng, `scripting` dùng để đọc trang đó, `clipboardWrite` dùng cho nút sao chép, `storage` dùng cho cài đặt và `offscreen` là phương án ghi clipboard trên phiên bản Chrome cũ. Không cấp quyền truy cập thường trực vào website.

### Lưu từ tập này đến hết (1.3.0)
Chỉ dùng tính năng này khi được trang nguồn và chủ sở hữu nội dung cho phép. Điều 14 của Syosetu cấm truy cập tự động ngoài API nếu chưa được phép. Không dùng để vượt đăng nhập, giới hạn truy cập hoặc DRM.
1. Mở tập muốn bắt đầu, mở tiện ích và bấm **Lưu từ tập này đến hết**.
2. Giữ nguyên tab truyện đang chọn. Tiện ích lưu từng tập, tuần tự theo liên kết thật với khoảng nghỉ giữa các tập, bỏ qua tập đã có và không đụng clipboard.
3. Khi xong hoặc dừng, bấm **Mở phần xuất ZIP**, rồi **ZIP tập N–M (.md)** để tải riêng các tập trong phiên. Bấm **Dừng** bất kỳ lúc nào; các tập đã ghi vẫn ở thư viện.
4. Nếu trang lỗi, liên kết nhảy số, tab đổi trang hoặc Chrome đóng, phiên dừng. Hãy kiểm tra tập cuối đã lưu trước khi bắt đầu lại. Không có tự tiếp tục ngầm.
