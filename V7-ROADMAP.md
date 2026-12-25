# Stol 5 — hướng V7 đã thống nhất
V7A: Nordic Blue theo mẫu 01, giữ nghiệp vụ V6, thêm tổng quan bàn, điều hướng desktop/mobile, đường tắt tới tính tiền và hiển thị ghi chú trên từng suất khi tính tiền. Dữ liệu demo lưu tại máy chủ nội bộ. Chưa phải hệ thống sản xuất.
## Các bước nghiệp vụ tiếp theo
- Một sản phẩm dùng chung, cấu hình riêng đối với từng quán (logo, menu, giá, bàn, quyền, thiết bị). Không tách source thành bản riêng cho mỗi quán.
- Chủ/admin quản lý thực đơn và quyền. Nhân viên được cấp quyền hoàn tiền (không bắt buộc chủ có mặt): ghi lý do, ai thực hiện, thời gian, suất và giao dịch gốc. Hoàn tiền thật phải theo khả năng POS/ngân hàng.
- Chuyển/gộp bàn, tách đơn; hủy món đã báo bếp bằng phiếu hủy và lý do. Không di chuyển hoặc hủy suất đang giao dịch một cách âm thầm.
- Giảm giá phần trăm theo suất hoặc bill. Admin tạo preset sinh viên 15%, sinh nhật 10%, nhân viên mức tùy quán. Mặc định chưa áp dụng chồng ưu đãi; nếu cần sẽ quyết định rõ. Phân bổ giảm giá bill theo kopeck để tổng các suất bằng tổng bill sau giảm, giữ ảnh chụp giá và hoàn tiền theo số thực thu, không tính lại suất đã thanh toán.
- Phương thức Перевод (chuyển khoản): trạng thái chờ đối soát, không được coi là xác nhận nhận tiền chỉ từ ảnh; lưu số tiền, thời gian, tham chiếu giao dịch nếu có, người ghi nhận và quản lý xác minh. Thực hiện через tài khoản doanh nghiệp được chấp nhận và tuân theo KKT; không dùng như cách né чек.
- Offline: ưu tiên một máy chủ nội bộ của quán để các thiết bị cùng Wi-Fi tiếp tục làm việc khi mất Internet. Nếu mất kết nối máy chủ, cần lưu bản nháp/hàng đợi bền vững trên thiết bị và chống xung đột/tạo trùng khi phục hồi. Dữ liệu và lệnh còn chờ phải sống qua đóng/mở app. Không xác nhận thanh toán card/QR khi chưa nhận kết quả ngân hàng; không tự thử lại giao dịch không rõ trạng thái. Khôi phục kết nối và thử nghiệm thực tế trước pilot. V7A chỉ có lưu dữ liệu trên máy chủ cục bộ như V6, chưa có PWA offline/device queue.
- Chốt ca, nhật ký và báo cáo doanh thu, tiền mặt/thẻ/QR/chuyển khoản/hoàn tiền tách biệt; giảm giá và tách phiếu bếp/bar.
- QR dự phòng có tích hợp ngân hàng: tạm gác cho tới khi biết tên phần mềm/kassa, ngân hàng, model thiết bị và chế độ QR. Không xây giả như thể thanh toán thật.

## V8A checkpoint
- Local owner setup with unique credentials, staff login, role checks at API, per-user refund permission and actor record for refunds. An admin can disable accounts or reset password. Menu create/edit/stop-list and variants are stored locally; existing portions retain price.
- One local server remains the source of truth inside the restaurant, no external Internet is required for server calculations. Future offline plan must separate loss of Internet (LAN server remains reachable) from lost LAN/server. Do not claim device-side queues/offline browser restart implemented. Add idempotent commands with client request IDs and server reconciliation before enabling queued payment actions. Never queue unknown card transactions for automatic retry.
- Local demo only. Before a live deployment: secure transport, multi-tenant isolation, durable database/backup, session/auth and abuse review, full audit, vendor-approved fiscal/terminal integrations and live device test.

### V8B
- Отдельный рабочий интерфейс и пространство владельца; отчёт смены, размен, расход наличных, фактический остаток, отклонение и неизменяемая история смен.
- Переводы на сверке владельцем с отдельным статусом; нет двойной оплаты; подтверждение в открытой смене.
- Далее: перенос/объединение столов, отмена отправленных блюд, скидки, реальная интеграция и офлайн-синхронизация.

### V8C
- Аналитика только владельцу: оплаченные чеки, возвраты, расходы, сравнения периодов, динамика, топ/редкие/нулевые продажи.
- Смены отдельно, открытие и закрытие кассиром; компактные категории и редактор варианта.

### V8D
- Личные рабочие смены персонала, ручные часы и график (в т.ч. повара), месячный табель и история исправлений; отдельны от кассовых смен.
- Отображение автора новых заказов, нижняя навигация управления, проверка ограничений владельца.

### V9A
- Перенос на свободный стол, объединение до оплаты, отмена оплачиваемых только до расчёта отправленных порций с причиной; отдельные талон-уведомления, журнал заказа.
- Далее скидки (цена в копейках, возврат по фактически оплаченной сумме), разделение заказа, интеграция и офлайн.

### V9B
- Скидка на выбранные порции или весь отправленный заказ до оплаты. Скидка заменяется, не суммируется. Новые порции требуют отдельной скидки или повторного применения до расчёта.
- Владелец настраивает 3 быстрых процента. Цены хранятся в копейках, распределение точное; оплаты, возвраты, отчёты и копия демо-чека используют фактическую цену. Скидка и её изменение записываются с причиной и автором. Скидка не меняет оплаченные и ожидающие оплаты позиции, Яндекс не участвует.
- Видимая версия V9B и /api/version. Следующий функциональный этап — разделение заказа; реальные интеграции и полноценное офлайн-восстановление ещё не реализованы.

### V9C
- Компактный список кухонных заказов и подробности по нажатию; печать и группировка сохранены.
- Кнопка скидки на кассе открывает выбор области и отдельный выбор порций. Массовое выделение/снятие выбора при отмене.
- Произвольный период отчёта владельца, сравнение с предыдущим равным периодом; фильтр закрытых смен по дате закрытия.
- Следующий этап: разделение заказа; технический офлайн и интеграция с оборудованием ещё впереди.

### V9D
- Явное изменение/снятие действующей скидки с предварительно выбранными неоплаченными порциями; текущая и новая суммы. Не затрагивает оплаченные чеки. Проверка актуальности конкретных порций вместо проверки изменений другого стола.

### V10A
- Nordic Blue: компактная двухпанельная рабочая область, мобильные вкладки Меню/Заказ и Позиции/Расчёт, фильтры столов, свернутые оплаченные позиции и чеки, краткая аналитика. Все существующие операции сохранены; отдельный стиль экрана, печать не менялась.
- Следующий функциональный этап — разделение заказа; реальные интеграции и полноценное офлайн-восстановление ещё не реализованы.


### V11A / M1
- Физическое разделение заказа по порциям: свободный или занятый неоплаченный стол, частично оплаченный источник; оплаченные порции и исторические чеки неизменны.
- Перемещение отправленных порций без повторного приготовления, отдельное уведомление кухни; сохранение идентификаторов, скидок и журнала.
- 48 автоматических тестов на Linux/Windows до обновления метаданных V11A. Пользователь подтвердил 9/9 ручных проверок, включая мобильный экран 390×844. Общая визуальная проверка, реальное оборудование и безопасность production ещё не завершены.
- Следующий этап M2: транзакционное хранилище, резервное копирование, конкурентные операции, идемпотентность, офлайн-восстановление и безопасность. Интеграции с ККТ/терминалами не реализованы.
