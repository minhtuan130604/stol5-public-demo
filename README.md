# Стол 5 · Demo tiếng Nga V11A

Đây là bản demo độc lập với FairShare. Không cần cài thư viện hay kết nối kassa/terminal thật. V8A yêu cầu đăng nhập tài khoản demo cục bộ.

## Mở trên Windows
1. Mở thư mục source Stol 5 đã cập nhật (trên máy Tuấn: `C:\Users\thu04\Downloads\Stol5-Demo\stol5`) trong PowerShell. Cần Node.js 22 trở lên.
2. Bấm đúp `Mo-demo-Windows.cmd` hoặc chạy `node server.mjs`.
3. Mở http://localhost:3000. Mở thêm tab http://localhost:3000/#kitchen (bếp) và http://localhost:3000/#cash (quầy). Mở **История** để xem các đơn đã đóng. Các tab dùng chung dữ liệu.
4. Muốn dừng: Ctrl+C. V4–V7 lưu bàn, đơn và hoàn tiền demo vào `stol5-data.json` cạnh mã nguồn. Giữ file này khi cập nhật, chỉ chạy một server demo trên cùng file. V3 không lưu đơn khi tắt máy chủ nên không có dữ liệu cũ để nhập.

## V8A Nordic Blue
- Nav desktop bên trái, nav mobile dưới đáy, màn tổng quan bàn Зал và màn gọi món Заказы. Có nút chuyển nhanh đến Касса.
- Những nghiệp vụ V7 tiếp theo được ghi trong V7-ROADMAP.md; chưa triển khai ở V7A.

## V8A – chủ quán và nhân viên
- Lần đầu mở trên chính máy chạy server qua 127.0.0.1, tạo tài khoản chủ quán: tên, login latin (ví dụ owner), mật khẩu tự đặt từ 8 ký tự. Không có mật khẩu mặc định. Phiên hết hạn sau 12 giờ hoặc server restart; vào lại bằng tài khoản đã tạo.
- Admin → Меню: thêm/sửa món, tên Nga–Việt, danh mục và biến thể/giá; Стоп-лист ngừng bán. Đơn đã gọi giữ giá ban đầu.
- Admin → Сотрудники: tạo nhân viên, chọn vai trò (manager/cashier/waiter), quyền hoàn tiền mặc định cho phép, đặt lại mật khẩu/vô hiệu hóa tài khoản. Chỉ chủ sửa menu và nhân viên; chủ/manager quản lý bàn. Người phục vụ và thu ngân đều có thể hoàn tiền nếu được cấp quyền, kèm tên người thao tác.
- stol5-users.json giữ mật khẩu băm có salt, không đưa vào ZIP hay chia sẻ. Không đổi/xóa file khi cập nhật. Bản này chưa dùng cho hệ thống thật; không mở cổng Internet. Dùng localhost để test, không coi HTTP LAN là bảo mật sản xuất.
- Offline: Node server cục bộ không cần truy cập Internet khi chạy nghiệp vụ demo. Nếu máy chủ/Wi-Fi ngắt, trình duyệt chưa có hàng đợi lưu đệm; mô hình này chưa phải PWA offline hoàn chỉnh.

## V7I: lịch sử bán hàng không trộn Yandex
- Bấm Готов sẽ trở về Касса. Phiếu Yandex chỉ xem ở Кухня → Архив. Dữ liệu nội bộ vẫn giữ để chống nhập lại và đối soát nhưng không hiện ở История bán hàng.

## V7H: Yandex chỉ xử lý đóng gói
- Nhập mã đơn → gửi bếp → Kасса / К сборке → Готов. Phiếu bếp vào archive, đơn không hiển thị trong lịch sử bán hàng. Không có bước chọn món thanh toán, không tự xác nhận tiền hoặc tạo чек. Nhân viên tự bấm готов trong ứng dụng Yandex riêng. Tổng giá menu chỉ để tham khảo, không phải tiền thu tại quầy.

## V7G: form riêng Yandex
- Form Nordic Blue cho tạo đơn giao hàng; nhập mã, kiểm tra trùng, báo lỗi trong form. Không dùng hộp prompt/confirm hệ thống cho Yandex.

## V7F: tên Việt dưới tên Nga
- 85 món, 130 biến thể đều có tên Việt trong menu-vi.mjs. Tìm kiếm tiếng Việt có dấu/không dấu. Phiếu bếp, đơn, kassa và lịch sử có dòng tiếng Việt nhỏ. Không đổi SKU hay giá; ghi chú tự do không tự dịch. Tên Việt cần quán rà lại cách gọi thực tế trước pilot.

## V7E: ghi chú đúng số suất
- Примечание → chọn số suất cần ghi chú (mặc định 1), nhập nội dung không cần ghi số vào chữ. Вcе áp dụng tất cả. Phiếu bếp gộp tổng số suất và ghi phía dưới số suất ngoại lệ (ví dụ ×7, 1 порция — без лука).
- Nếu có yêu cầu khác nhau hoặc loại phục vụ khác nhau, chọn riêng từng suất để không gắn nhầm ghi chú. Không sửa dữ liệu đã gửi.

## V7D: giảm thao tác
- Đơn đang gọi → **Весь заказ / В зале / С собой**: một lần bấm cho mọi món chưa gửi và mặc định cho món thêm tiếp. Không sửa phiếu đã gửi bếp.
- **Примечание** mở một ô ghi chú chung với số lượng chọn trước cho các suất chưa gửi cùng món/cùng biến thể. Nếu cần ghi riêng cho từng suất thì chọn **Разные комментарии по порциям**. Ghi chú khác nhau đang tồn tại được bảo toàn khi mở lại.
- **Кухня**: mỗi lượt khách là một thẻ, các nhóm ăn tại quán/mang về và các lần gọi thêm được đặt bên trong. In một lượt gọi món ra một phiếu có các nhóm. In lại một lượt gọi thêm chỉ in bản sao, không thay đổi đơn. Legacy không có ID đơn được hiển thị riêng thay vì ghép theo số bàn sai.

## Luồng V7B
- Зал → ＋ Заказ Яндекс Еда: nhập mã đơn bên ngoài, chọn món, gửi phiếu ghi rõ Yandex và С СОБОЙ. Không chiếm bàn vật lý. Касса chỉ ghi nhận hoàn thành đóng gói, không thu tiền lại, không hoàn tiền Yandex qua POS.
- Заказы → В зале / С собой: chọn mặc định cho món mới; từng suất nháp có nút đổi hình thức. Gửi bếp ghi hai nhóm chung mã đơn, hiển thị/in chung một phiếu cho lượt gửi. Không thay đổi suất đã gửi.
- Кухня → Открытые/Архив: dựa vào việc đơn còn mở hay đã thanh toán hết, không phải trạng thái nấu. Phiếu cũ không liên kết được với đơn mở được ghi vào kho lịch sử, không cấp số cũ giả. Tìm theo bàn/đơn/phiếu/ngày; phiếu mở sắp cũ đến mới, lịch sử mới đến cũ. Giờ Moscow, số đơn và số phiếu độc lập, tăng dần từng ngày và lưu qua restart.
- История → chọn đơn → Оплаты → Повторная печать: in bản sao чек mô phỏng từng giao dịch đã thanh toán, có ngày/giờ, loại phục vụ, số đơn; không tạo giao dịch mới. Nếu receipt cache cũ không còn thì lấy dữ liệu gốc từ đơn đã đóng. Chưa kết nối máy in/kassa thật, in nhiều phiếu qua dialog trình duyệt (ngắt trang); cần thử với máy in bếp.
- V7B không giới hạn 100 phiếu mới trong bộ lưu demo; lưu lâu trên file JSON cục bộ, chưa phải lưu trữ production.
## Menu thực tế
- `menu.mjs`: 85 mục, 130 lựa chọn tính giá từ bốn ảnh: súp, wok, bún/mì, cơm, salad, đồ uống và 20 set trưa. Giờ trưa 10:00–16:00 được hiển thị, không tự khóa ngoài giờ trong bản demo.
- Chỉ hiện một nhóm khi duyệt; tìm kiếm qua tất cả nhóm. Món có biến thể yêu cầu chọn đúng cỡ hoặc loại trước khi thêm. Giá và tên biến thể đi theo từng suất vào phiếu bếp, quầy và lịch sử. Đơn đã nhập ở V4/V5 giữ nguyên.
- Thành phần món là mô tả rút gọn từ ảnh, không phải bảng thông tin dị ứng; đối chiếu lại với quán trước khi dùng thực tế. Không thêm món không có trong bốn ảnh.
- Tham khảo bố cục POS: [Lightspeed](https://o-series-support.lightspeedhq.com/hc/en-us/articles/31329344176283-Processing-a-sale) và [Square](https://squareup.com/help/us/en/article/6424-create-menus-with-square-for-restaurants).

## Thử quy trình
- **Зал**: bấm **Выбрать** để đổi bàn hoặc tìm theo số; vào **Настроить** để thêm bàn hoặc xóa bàn trống. Sau đó dùng **Поиск по всему меню** để tìm tên, thành phần hoặc biến thể ở mọi nhóm. Chọn bàn 5, mở **Фо бо** và chọn **600 мл · 550 ₽** hoặc **1000 мл · 650 ₽**; nút **+** ở đơn sẽ thêm đúng cỡ đó. Bấm **Добавить примечание** để ghi riêng từng suất (ví dụ «Без лука» hoặc «Поострее»). Ghi chú đi theo món lên phiếu bếp. **−** chỉ giảm món chưa gửi; sau khi gửi vẫn có thể gọi thêm bằng menu. Bấm **Печать на кухню**: trình duyệt mở hộp thoại in phiếu gồm số bàn, tên món, số lượng, không có giá. Chỉ món mới vào phiếu này. Có thể chọn lưu PDF thay cho máy in.
- **Кухня**: tab bếp chỉ là danh sách phiếu để in lại; bếp không cần thao tác để bàn được tính tiền. Hộp thoại không xác nhận máy đã in thành công; nếu hủy, lấy lại phiếu trong **Кухня**.
- **Касса**: tích một suất phở, bấm **Картой** hoặc **СБП / QR**. Terminal demo hiện số tiền của suất đã chọn. Dùng **Подтвердить (демо)** để gạch đúng một suất; hoặc **Отклонить (демо)** để mở lại suất. Trả hết các suất của bàn thì bàn tự về **Свободен**, miễn không còn món nháp. Không cần nút kết thúc hay xác nhận từ bếp.
- **Thanh toán nhanh:** chọn **Выбрать всё** để lấy mọi suất đã gửi bếp và chưa trả tiền, hoặc **Снять выбор** để bỏ chọn (không xóa món). Chọn **Наличными**, nhập số rúp nhận được hoặc bấm **Без сдачи** nếu khách trả đúng. Demo hiện **Сдача** và chỉ cho xác nhận khi đủ tiền.
- **История**: mở một đơn đã đóng để xem món, ghi chú từng suất, các lượt thanh toán và các khoản đã hoàn. Chọn **Оформить возврат (демо)**, tích một suất hoặc chọn tất cả các suất chưa hoàn, ghi lý do và xác nhận. Lần hoàn xuất hiện trong lịch sử mà không mở lại bàn; mỗi suất chỉ được hoàn một lần. Xóa bàn trống không xóa đơn cũ.
- Phiếu demo vẫn xem/in lại được sau khi bàn về trống. Máy chủ giữ phiếu bếp và phiếu thanh toán được tạo từ V7B; dữ liệu cũ không thể khôi phục nếu đã bị giới hạn 100 phiếu ở bản trước.
- Kiểm thử tự động: `node --test smoke.test.mjs`.

### Thử từ điện thoại (tùy chọn)
Chỉ làm trên mạng riêng tin cậy, với dữ liệu giả. Dừng server cũ. Trong PowerShell chạy `$env:HOST='0.0.0.0'; node server.mjs`. Mở `http://IP-LAN-của-máy-tính:3000` trên thiết bị cùng Wi-Fi. Windows Firewall có thể cần cho phép mạng Private. Chương trình chưa có đăng nhập; không mở port ra Internet, không dùng cho đơn thật.

### Mã nguồn
- `public/`: giao diện và tương tác trên trình duyệt.
- `desk.mjs`: trạng thái bàn, món, lượt gửi bếp, giao dịch demo. Mỗi suất có ID riêng; tiền lưu bằng kopeck.
- `server.mjs`: server Node, lưu dữ liệu demo cục bộ. Bước tích hợp sau cần biết phần mềm quán và terminal; không nhúng khóa API vào trình duyệt. Cần thêm phân quyền, lưu trữ và sao lưu cấp sản xuất, phục hồi giao dịch chưa rõ kết quả, kết nối POS/terminal và phát hành чек thật trước khi dùng thực tế.

## V8B — отдельная касса, управление и смены
- После входа владелец видит отдельное управление (Отчёты, Меню, Сотрудники, История). Кнопка в шапке открывает рабочее место кассира отдельно; у сотрудников этой кнопки нет. Кассир и менеджер видят Отчёт в рабочем месте; официанту отчёт недоступен.
- Откройте смену через Отчёт, указав размен. Для совместимости первая оплата без открытой смены создаёт смену с нулевым разменом. После закрытия новой сменой нужно явно открыть кассу.
- Оплаты, возвраты и наличные расходы записываются с временем и сотрудником. Отчёт показывает разбивку наличные/карта/СБП/перевод, возвраты, продажи за вычетом возвратов, расходы и расчётный остаток. При закрытии введите фактический остаток, поясните разницу. Закрытые отчёты неизменны и доступны для повторной печати. Продажи прежних версий остаются в истории, не приписываются новой смене.
- Перевод — запись на сверку, не подтверждение банка. Позиции блокируются от повторной оплаты, остальные можно оплатить. Только владелец подтверждает поступление или отклоняет запись. Не подтверждённый перевод не включается в выручку. Если подтверждение позже закрытия смены, оно записывается в новую открытую смену; исходный отчёт сохраняет сумму на сверке.
- Внутренний отчёт — не фискальный Z-отчёт. Все оплаты, возвраты и чеки остаются демонстрационными. Реальная интеграция ККТ/терминала/банка не реализована.

## V8C — аналитика владельца и мобильное управление
- В разделе владельца «Отчёты» выбираются сегодня, последние 7 дней, текущий месяц. Сравнение: вчера, предшествующие 7 дней, предыдущий месяц до соответствующего числа. Текущий день может быть неполным. Границы дат — Москва.
- Данные берутся из оплаченных чеков (включая прошлые версии), возвратов по дате возврата и зарегистрированных кассовых расходов. Не учитываются Яндекс и переводы до подтверждения. Не дублируются операции из журнала смен. Показатель после расходов — не прибыль.
- Карточки выручки, возвратов, расходов, числа чеков, среднего чека, порций, сравнения периодов, динамика, разбивка по способам оплаты; топ и редкие продажи по количеству порций, активные блюда с нулевыми продажами.
- Данные аналитики возвращаются API только владельцу. «Смены» у владельца — для просмотра и сверки переводов; кассир/менеджер на рабочем месте самостоятельно открывает и закрывает смену. Баннер открытия виден на рабочем месте, когда смена закрыта.
- В меню категории представлены компактной полосой, не нативным выпадающим списком. В редакторе цены видны сразу; переводы названий вариантов, доступность, описание и подкатегория раскрываются при необходимости.

## V8D — персонал, табель и нижняя навигация
- В рабочем месте сотрудник нажимает «Моя смена → Начать / Завершить»; время фиксируется сервером. Это не кассовая смена и не связано с открытием/закрытием кассы.
- Владелец в «Смены» видит работающих сегодня, график, фактическое время и месячный табель по каждому сотруднику. Можно создать план отдельно, либо ввести фактические часы вручную (в том числе поваров без аккаунта), выбрать существующий аккаунт, исправить часы с обязательной причиной. Записи одного человека одного типа не могут пересекаться. Плановые часы отдельно, открытые смены не начисляются. Перерывы, часовые ставки и расчёт зарплаты не реализованы.
- Сотрудник видит собственные записи, только владелец видит общий табель и может его редактировать. Переключение «Касса / Управление» доступно только владельцу; сервер проверяет права вне зависимости от интерфейса.
- Новые позиции сохраняют принявшего заказ, кухонные талоны — отправившего, чеки — кассира/подтвердившего операцию; в старых данных отсутствующий автор не восстанавливается искусственно.
- Нижняя навигация администратора закреплена, на телефоне полноширинная с иконками. Визуальный просмотр на реальном телефоне остаётся за пользователем.

## V9A — перенос, объединение, отмена
- В текущем заказе обычного стола: «Действия с заказом». Перенос в свободный стол сохраняет номер заказа, позиции и предыдущие оплаты; нельзя переносить при ожидающей оплате. Объединение с занятым столом доступно до оплаты обоих заказов, сохраняет историю номеров и кухонных талонов. Яндекс не участвует.
- Для отмены отправленной неоплаченной порции выберите нужные позиции и укажите причину. Оплаченные/ожидающие подтверждения позиции не отменяются. Отмена не является возвратом и не создаёт чек или выручку. Если ничего не остаётся, стол освобождается. Если оставшиеся позиции оплачены, заказ закрывается с уже существующими оплатами.
- При изменениях ранее отправленных блюд создаётся отдельный кухонный талон-уведомление в той же карточке заказа: перенос/объединение/отмена. Печать — через браузер. Сохраняются сотрудник, время, причина, исходный стол/номер и действия в истории. При перепечатке исходного талона виден исходный стол и текущий стол при переносе.
- Оплата и печать по-прежнему демонстрационные. Скидки, разделение заказов, интеграция ККТ/терминала и офлайн-синхронизация — следующие этапы.

## V9B — Giảm giá
- Касса: gửi các món vào bếp trước. Chọn các suất cần giảm giá rồi bấm **Скидка на выбранные**; bấm **Скидка на весь заказ** khi toàn bộ đơn đã gửi bếp và chưa thanh toán.
- **Студент 15%**, **День рождения 10%** là mặc định. Chủ quán → Управление → Отчёты → Настройка скидок để đổi các mức và thêm mức **Сотрудник** (0% ẩn phím nhanh). Hoặc nhập 0–100% và lý do. 0% bỏ giảm giá, không cộng dồn ưu đãi. Món gọi thêm sau không tự được giảm; áp dụng lại trước lần thanh toán đầu hoặc chọn các suất mới.
- Tổng giảm được làm tròn theo kopeck trên tổng giá gốc của phạm vi chọn, phân bổ theo phần lẻ lớn nhất. Giá gốc, giá thực thu, tỷ lệ, lý do, người thực hiện và thời điểm được lưu. Thu từng suất/hoàn tiền theo giá thực thu, không tính lại suất đã thanh toán; không sửa giảm giá khi có giao dịch đang chờ. Hóa đơn 0 ₽ chỉ có thể kết thúc trong luồng tiền mặt demo với số tiền 0, không giả lập thu thẻ/QR/transfer.
- Phiếu demo hiển thị giá trước giảm, sau giảm, tổng giảm; báo cáo chủ có tổng giảm đã áp dụng trên các suất đã thanh toán, hoàn tiền vẫn tách riêng. Bếp không bị đổi phiếu khi chỉ giảm giá.
- Góc trên có nhãn V9B; kiểm tra chính xác máy chủ bằng GET http://127.0.0.1:3002/api/version (build V9B, apiRevision 21). Giữ stol5-data.json và stol5-users.json khi cập nhật, không chạy đồng thời hai server cùng file.
- Đây là demo: chưa kết nối máy thanh toán/фискальный регистратор. Bước tiếp: tách đơn vật lý, kiểm thử offline/thiết bị thực tế.

## V9C — điều chỉnh theo phản hồi thực tế
- Кухня → Открытые / Архив: danh sách gọn một dòng theo đơn, có số đơn, thời gian, số suất, số phiếu, kiểu phục vụ và cảnh báo thay đổi/hủy. Chọn dòng để xem đầy đủ nhóm ăn tại quán/mang về, tên Nga–Việt, ghi chú, dồn các lần gọi thêm và từng nút in lại. Không thay đổi logic in phiếu.
- Касса: nút **% Скидка** luôn nhìn thấy với bàn thường, kể cả khi chưa chọn món. Chọn **На весь заказ** hoặc **На отдельные блюда** rồi chọn suất ngay trong form (không cần chọn ở ngoài). Điều kiện thanh toán/giá và lịch sử như V9B; toàn bill phải gửi hết món trước khi áp dụng giảm giá và chưa thanh toán.
- Заказы → Действия с заказом → Отменить отправленные блюда: **Выбрать всё / Снять выбор**, đếm số suất; chỉ cho hủy các suất gửi bếp chưa thu tiền; lý do bắt buộc. Hủy xong vẫn tạo phiếu riêng cho bếp.
- Управление → Отчёты: nhập С даты và По дату (trùng nhau để xem một ngày), **Показать**. Tối đa 366 ngày, không vượt ngày hiện tại; doanh thu theo ngày thanh toán, hoàn và chi theo lúc phát sinh, so sánh giai đoạn liền trước có cùng số ngày. Mốc ngày giờ Moscow. Các kỳ nhanh vẫn nguyên. Смены/Отчёт → Закрытые смены có lọc ngày đóng ca và luôn giữ ca đang mở.
- Kiểm tra bản chạy: V9C ở header và GET /api/version trả V9C, apiRevision 22. Không thay đổi dữ liệu cũ.

## V9D — chỉnh hoặc bỏ giảm giá
- Sau khi áp dụng giảm giá trên bàn, Касса hiện **Скидка применена → Изменить / снять**. Bấm vào sẽ chọn sẵn các suất chưa thanh toán đang giảm; chọn lại suất nếu cần.
- Sửa tỷ lệ ở **Новый размер скидки, %** rồi **Сохранить скидку**. Giữ lý do cũ nếu đồng nhất. Bấm **Снять скидку** rồi **Подтвердить снятие скидки** để về đúng giá gốc. Tỷ lệ mới không cộng dồn với tỷ lệ trước.
- So sánh bản giá từng suất khi lưu, không bị chặn chỉ vì bàn khác thay đổi. Suất đã thu tiền hoặc đang giao dịch không bị chỉnh; чек đã thu và lịch sử giữ nguyên.
- Header và /api/version: V9D, apiRevision 23. Giữ dữ liệu cũ.

## V10A — Nordic Blue: bố cục tinh gọn
- Tham khảo KiotViet touchscreen: https://www.kiotviet.vn/ung-dung-kiotviet-cafe-nha-hang-touchscreen/ ; Lightspeed POS: https://o-series-support.lightspeedhq.com/hc/en-us/articles/31329344176283-Processing-a-sale ; iikoWaiter: https://store.iiko.ru/iikowaiter . Học cách tổ chức vùng chức năng và luồng thao tác, không sao chép nhận diện.
- Desktop: thực đơn và đơn hàng nằm riêng trong hai vùng cuộn; tổng và nút gửi bếp/tính tiền luôn ở cuối khung đơn; trạng thái mới/đã gửi gom theo nhóm. Tìm kiếm và danh mục ở đầu menu.
- Mobile/tablet nhỏ: hai tab Меню / Заказ và Позиции / Расчёт, thanh điều hướng dưới. Không cần cuộn qua toàn bộ menu để đến đơn. Các nút ghi chú, cách phục vụ, chuyển/gộp/hủy, giảm giá được giữ. Chọn mang về cả đơn vẫn áp dụng cho món gọi thêm sau.
- Зал: lọc tất cả/trống/đang dùng, đơn Yandex riêng. Касса: suất đã thu và чек cũ thu gọn; giảm giá/sửa giảm giá vẫn nổi bật; cách thanh toán dạng 2×2.
- Admin: bốn số liệu chính trước, biểu đồ và top món; các số liệu phụ và món ít bán mở khi cần. Chọn ngày và các kỳ nhanh giữ nguyên; ca làm và ca tiền tách biệt, thanh điều hướng dưới như bản cũ.
- Mã style màn hình riêng public/polish.css; print stylesheet cũ được giữ. Server V10A/apiRevision 24. Chạy node --test smoke.test.mjs. 37 kiểm thử tự động đạt; trình duyệt kiểm tra trực quan localhost chưa kết nối được, chưa xác minh bố cục trên thiết bị thật.


## V11A — Tách đơn vật lý (M1)
- **Заказы → Действия с заказом → Разделить заказ**: chọn từng suất chưa thanh toán, chọn bàn đích trống hoặc đang có đơn chưa thanh toán. Bàn trống tạo đơn mới; bàn đang dùng nhận suất vào đơn hiện có. Đơn đã thu một phần vẫn có thể chuyển suất chưa thu; chuyển hết suất chưa thu sẽ hoàn tất đơn nguồn nếu phần còn lại đã trả. Không tạo thanh toán hoặc чек mới.
- Giữ ID suất, giá, ghi chú, cách phục vụ và phân bổ giảm giá. Không chuyển suất đã trả, đơn có giao dịch pending, bàn đích đã thu một phần hoặc đơn Yandex. Chuyển tất cả suất của đơn chưa thu dùng luồng chuyển/gộp bàn hiện có.
- Món nháp không tạo phiếu. Món đã gửi giữ trạng thái, bếp chỉ nhận thông báo di chuyển và nhãn không nấu lại. Phiếu gốc và giao dịch lịch sử giữ nguyên trong thao tác tách.
- M1: 48/48 kiểm thử tự động đã PASS trên Linux và Windows trước khi cập nhật metadata V11A; kiểm thử HTTP, khởi động lại server với JSON synthetic, phân quyền và rollback. Tuấn xác nhận 9/9 mục kiểm thử thủ công, gồm tách đơn đã thu một phần vào bàn đang dùng và mobile 390×844, ngày 25/12/2026. Đây không phải xác nhận tất cả màn hình, in thiết bị thật, chạy đồng thời hay production security.
- Build V11A, API revision 25. Kiểm tra GET /api/version; chạy `node --test smoke.test.mjs m1a.test.mjs m1b.test.mjs`.
- Tiếp theo M2: giao dịch dữ liệu bền vững, backup/restore, idempotency, revision/đồng thời, offline/reconcile, bảo mật và cấu hình triển khai. Chưa kết nối thanh toán thật/KKT/terminal. Không mở demo ra Internet.

## M2-B1 — SQLite storage foundation
- JSON остаётся режимом по умолчанию. Экспериментальный режим запускается только с STOL5_STORAGE=sqlite, явным STOL5_SQLITE_PATH и отдельным STOL5_USERS.
- SQLite хранит последний валидный снимок состояния и отдельную ревизию сохранения. Схема версии 1 не смешивается с state.version и API revision 25.
- Используются journal_mode=DELETE и synchronous=FULL. WAL не включается. JSON не читается и не изменяется в SQLite-режиме, миграция и автоматический fallback отсутствуют.
- storage.mjs проверяет снимок, отклоняет устаревшие ревизии, сохраняет через транзакцию и закрывает соединение явно.
- Это transitional snapshot persistence. Многопроцессная безопасность, миграция, backup/restore и production readiness этим batch не подтверждаются.

### M2-B1 — review and safe test startup (Windows PowerShell)

JSON is still the default (or explicitly `STOL5_STORAGE=json`).
SQLite is experimental, loopback-only, one server process per database.
It uses an existing dedicated directory outside the source tree, with only
the explicitly named .sqlite database and .json user file (plus their temporary
journal/write files). First startup requires an empty directory; never copy
runtime data or accounts into it. Restart with the same two paths.
An unknown storage mode, missing/corrupt snapshot or stale persisted revision
fails closed; no migration or JSON fallback. The persistence revision is captured
when the server loads the snapshot and compared inside the write transaction.
Derived menu fields are rebuilt as in JSON mode.

Use synthetic data only. In a separate PowerShell window:

```powershell
Set-Location "$HOME\Downloads\Stol5-Demo\stol5"
$qa = Join-Path $env:TEMP ("stol5-sqlite-qa-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $qa | Out-Null
Remove-Item Env:STOL5_DATA -ErrorAction SilentlyContinue
$env:STOL5_STORAGE = "sqlite"
$env:STOL5_SQLITE_PATH = Join-Path $qa "desk.sqlite"
$env:STOL5_USERS = Join-Path $qa "users.json"
$env:HOST = "127.0.0.1"
$env:PORT = "3002"
node server.mjs
```

Open http://127.0.0.1:3002, create only a synthetic owner and test orders.
Stop with Ctrl+C; repeat only the final node command in that same window to
verify restart. Close the separate PowerShell window when finished.
Do not point the demo at production data. WAL remains disabled. No backup,
migration, LAN deployment, multi-process coordination or offline support is
provided by this batch.

Regression: `node --test smoke.test.mjs m1a.test.mjs m1b.test.mjs m2b1.test.mjs`.

## M2-B2 — offline migration, backup and restore (experimental)

Run only against **synthetic, isolated data**, with the source server stopped.
No automatic migration, live backup, in-place restore, WAL, replication or
production readiness is provided. The `--offline-confirmed` flag is the
operator's confirmation, not a process lock. Checks reject known journal/tmp
files and changes to captured source bytes, but cannot prove that other
processes are stopped. Use a single operator and a private local directory.
Backups contain account hashes and business records: restrict access using
Windows ACLs / filesystem permissions, encrypt storage where appropriate, and
do not upload real backups to chat. Checksums detect corruption, not malicious
replacement of the entire backup and manifest. Publication uses a unique
staging directory and same-parent rename; power-loss durability of directory
metadata and concurrent external destination mutations are not guaranteed.

All commands require explicit paths. A migration or restore destination must
not exist, its parent must exist, and it must be outside the source project.
Backup parent must already exist outside the project. Backup IDs are unique,
and source files are never opened in write mode. Existing directories and
files are never removed to make room. Only `desk.sqlite`, optional
`users.json`, and `manifest.json` are accepted in a backup.
Use an explicitly supplied valid user file for nonempty snapshots (including
nonzero app revision); account bytes remain unchanged.

Legacy compatibility is deliberately conservative: required tables, tickets,
receipts and orders must exist with correct types. Only absent optional
shifts, attendance, managed catalog and instance may receive documented
defaults. A legacy catalog is retained when available, otherwise the bundled
menu default is used for future orders only. Incomplete financial records,
invalid amounts, missing identifiers or inconsistent open shifts are rejected;
historical amounts are not recalculated. Pending payments block migration
until reconciled in the source; backup/restore preserves valid pending
records without settlement. Existing SQLite backups from earlier experimental
formats are not supported. This is a conservative structural/domain validation
gate, not a full accounting audit.

Example PowerShell (replace the input paths with synthetic fixtures made by
a test/demo in a separate directory; these commands do not make real data):

```powershell
$qa = Join-Path $env:TEMP "stol5-recovery-qa"
# Create the private QA directory and synthetic source.json/source-users.json first.
$backupParent = Join-Path $qa "backups"
New-Item -ItemType Directory -Path $backupParent -ErrorAction Stop | Out-Null
$dest = Join-Path $qa "migrated"
node recovery.mjs migrate "--source=$qa\source.json" "--users=$qa\source-users.json" "--destination=$dest" --dry-run
# After validating output and stopping the synthetic source server:
node recovery.mjs migrate "--source=$qa\source.json" "--users=$qa\source-users.json" "--destination=$dest" --offline-confirmed
node recovery.mjs backup "--database=$dest\desk.sqlite" "--users=$dest\users.json" "--destination=$backupParent" --offline-confirmed
# Select the exact directory printed by backup; never choose an active data directory.
$backup = Read-Host "Exact backup directory"
node recovery.mjs restore "--backup=$backup" "--destination=$qa\restored"
```

Check each command's exit code before proceeding. The restored directory has
only the database and associated users file; use the M2-B1 loopback startup
in a separate PowerShell window with those exact paths, no STOL5_DATA variable.
The application rotates its instance identifier on server restart as before.

Regression:
`node --test smoke.test.mjs m1a.test.mjs m1b.test.mjs m2b1.test.mjs m2b2.test.mjs`.

## M2-C1 — experimental server mutation protocol 1

The legacy `POST /api/action` body remains supported (API revision 25,
build V11A). The existing browser UI still uses the legacy path; it does not
yet gain the new protection. New clients must opt in explicitly by adding
one nested `mutation` object to the existing action payload:

```json
{
  "action": "add",
  "table": 5,
  "dish": "s-pho-bo-1",
  "mutation": {
    "protocol": 1,
    "requestId": "12345678-1234-4123-8123-123456789abc",
    "expectedVersion": 0,
    "expectedInstance": "instance-from-api-state"
  }
}
```

Generate a fresh lowercase UUIDv4 per intended operation and capture the version
and instance from the last accepted authenticated state. The outer action's
existing fields (including discount-specific expectedVersion/expectedLines)
remain independent business constraints. Keep the **exact original payload**
for retry after timeout/lost response; never create a new request ID for an
uncertain operation. A completed retry from the same authorized actor returns
current visible state plus `mutationAck: {requestId, appliedVersion, replayed}`.
It is not a reconstruction of the original response. Acknowledgement recognition
occurs before stale-version/instance checks so restart is safe. Unknown or
changed payload/actor for an already-used ID is rejected.

Structured errors include `code`, latest `version` and `instance`:
`INVALID_MUTATION` (400), `STALE_STATE` and `REQUEST_ID_CONFLICT` (409),
`MUTATION_LEDGER_FULL` and `VERSION_EXHAUSTED` (503). Conflict handling is
manual at this stage: refresh state and review before initiating a genuinely
new operation. Authorization is checked on each request, after reading the
body, including replay. Account management routes are not part of this protocol.

Ledger entries store UUID, authenticated actor ID, SHA-256 canonical payload
fingerprint and applied application version, not payload/response text or
credentials. The ledger is persisted with the same snapshot update as the
business action and validated on load; it is excluded from visible state.
Failed persistence rolls back both. Global revision checking is conservative:
even unrelated changes conflict. JSON and SQLite retain the ledger; SQLite
offline backup/restore preserves it as part of the snapshot. Restoring an
older backup can lose acknowledgements made after that backup: do not
automatically resend uncertain financial operations across a rollback.

The experimental cap is 10,000 accepted keyed operations per dataset.
At capacity, replays work but new keyed mutations fail closed, without eviction.
There is not yet a production retention or compaction policy; plan it before
real deployment. Legacy unkeyed calls remain compatible but have no new
idempotency guarantee and must not be used as a fallback for failed keyed calls.
Single server process only; no LAN enablement, multi-process coordination,
client synchronization, actual payment-provider idempotency or offline queue
is implemented in M2-C1.

Regression:
`node --test smoke.test.mjs m1a.test.mjs m1b.test.mjs m2b1.test.mjs m2b2.test.mjs m2c1.test.mjs`.

### M2-C2 — browser mutation gateway (V11A / API 25)

The authenticated state advertises `mutationProtocol: 1`. The client requires
this capability and uses a single protected gateway for business actions.
It saves the exact request with its actor ID in per-tab session storage before
sending, fences polling and stale dialogs, and verifies the acknowledgement
before allowing a new action. Uncertain replies block new mutations; the
original actor may manually retry with the exact same request ID and payload.
A replay or recovery never automatically prints a ticket/receipt. A confirmed
first-attempt domain rejection can clear the pending request; ambiguous failures
cannot. No legacy fallback is used by this client.

If an older restore lost an acknowledgement, check the order, receipts and
payment history before using the two-step manual reconciliation control.
That control only dismisses the saved request; it does not settle, reverse
or verify an external payment. Do not clear browser storage to bypass an
unresolved operation. Session storage survives reload within the same tab,
not guaranteed tab closure, device loss, or manual storage cleanup. No
cross-tab recovery, offline action queue, or real payment-provider guarantee
is provided. The server still enforces the transaction and revision checks.
External account-management APIs remain separate.

Regression:
`node --test smoke.test.mjs m1a.test.mjs m1b.test.mjs m2b1.test.mjs m2b2.test.mjs m2c1.test.mjs m2c2.test.mjs`.

### M2-D1-B — durable browser mutation recovery (V11A / API 25)

This batch supersedes the session-storage recovery described in M2-C2.
The business gateway retains the exact request and actor in the origin's
localStorage journal before dispatch. Exclusive Web Locks serialize journal
inspection, migration, dispatch, acknowledgement, retry and reconciliation
across cooperative tabs. A storage event invalidates cached journal state;
the next confirmed server refresh rechecks it. A different actor sees a
generic blocking warning, not the saved payload. Login/logout and staff
administration are coordinated with the same lock but never journal credentials.
The server advertises mutationActorBinding: 1 and checks X-Stol5-Actor against
the authenticated actor for protected action and staff requests. Older API
clients without that header remain compatible, but are not coordinated.

Existing per-tab stol5.pendingMutation.v1 records migrate only for the owning
actor, with durable read-back and exact matching before deleting the legacy
record. Identical interrupted migration is safe; conflicts, unknown legacy
formats, malformed records and storage/lock failures block business actions.
No migration dispatches a request. Before updating, resolve outstanding
operations in every old tab, close all old clients, and reload the updated
client. A closed legacy tab's session storage cannot be discovered by another
tab; do not assume such a request migrated.

Supported clients must have localStorage, Web Locks, and secure-context
browser APIs. On unsupported/nonsecure origins (including ordinary HTTP LAN
addresses), business mutations fail closed. There is no unsafe fallback.
The journal is shared only within the same browser profile and origin,
not across devices, ports, profiles, or cleared browser data. It is not a
general offline queue. Retry is manual, exact-body and actor-bound. Neither
recovery nor migration automatically dispatches, prints, refunds or settles.
Manual reconciliation requires two steps and a fresh matching server state;
it only dismisses local evidence after operator review, not external payment
verification or cancellation. Do not clear browser data to bypass a warning.

Full regression (isolated synthetic fixtures):
`node --test smoke.test.mjs m1a.test.mjs m1b.test.mjs m2b1.test.mjs m2b2.test.mjs m2c1.test.mjs m2c2.test.mjs m2c3.test.mjs m2d1a.test.mjs m2d1b.test.mjs`.

### M2-D2 — read-only reconciliation

The updated client requires mutationReconciliation: 1. Its recovery button
queries POST /api/mutation-status with the exact saved mutation and actor
header; it does not resend /api/action. The server checks authenticated actor,
current action permission and the canonical fingerprint against the ledger.
APPLIED evidence must match the request ID and precise applied revision,
then a fresh authoritative state and the exact durable entry before clearing.
UNKNOWN (including foreign entries and older restores) is not proof of failure.
CONFLICT, invalid evidence and unavailable server preserve the journal.
Manual two-step review remains an explicit local dismissal, not a financial
confirmation. No reconciliation prints or creates a business transaction.
