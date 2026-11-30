課勤 KEQIN | Web Development Portfolio
Version 1.4.1 — Portfolio demo

快速體驗（毋須登入或安裝）
1. 將 ZIP 完整解壓。
2. 使用 Chrome 或 Microsoft Edge 開啟 dashboard.html。
3. 可查看出勤總覽、達標課表、課堂記錄、課程設定及試算。
4. 如瀏覽器限制本機儲存，可在項目目錄執行 python -m http.server 8000，再開啟 http://localhost:8000/dashboard.html。

瀏覽器擴充功能（選用）
1. 開啟 chrome://extensions 或 edge://extensions。
2. 啟用開發人員模式，選擇載入解壓縮擴充功能。
3. 選擇包含 manifest.json 的 Keqin_Portfolio_Demo 資料夾。
4. 透過工具列的課勤圖示開啟總覽；讀取 MyPortal 功能需要本人登入 VTC。

說明
此版本包含原項目的網頁、計算邏輯、課表預測及擴充功能源碼。
初始出勤記錄全部為獨立生成的虛構示例；原有課程及課表設定保留作功能展示。
達標課表使用原項目固定的2026年11月至12月課表，並非即時課表。
本項目不是 VTC 官方軟件；不需要提供學校密碼，不會修改官方出勤記錄。
未使用真實 MyPortal 帳戶進行本次端到端測試。

開發方式：AI 輔助開發（Vibe Coding）。
