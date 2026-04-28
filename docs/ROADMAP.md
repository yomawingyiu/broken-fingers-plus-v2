# BROKEN FINGERS PLUS — v2 重構實作路線圖

> 本文件依優先順序排列五個階段的修復任務，每個階段包含預估工時、相依性、風險評估，以及驗收標準。

## 階段總覽

| 階段 | 主題 | 預估工時 | 風險 |
|---|---|---|---|
| **第一階段** | 緊急安全修復 | 1–2 週 | 🔴 高 — 涉及登入流程改變 |
| **第二階段** | 財務正確性修復 | 2–3 週 | 🔴 高 — 涉及金額計算與資料遷移 |
| **第三階段** | 核心功能補全 | 3–4 週 | 🟠 中 — 新功能開發 |
| **第四階段** | 效能優化 | 2–3 週 | 🟡 低 — 不影響業務邏輯 |
| **第五階段** | 品質提升 | 2–3 週 | 🟢 低 — 增量改進 |
| **總計** | | **10–15 週** | |

各階段必須循序執行 — 第二階段倚賴第一階段的角色權限系統，第三階段倚賴第二階段的整數分計算，依此類推。

---

## 第一階段：緊急安全修復（1–2 週）

### 目標
消除可被任何人讀取或繞過的安全漏洞。**完成本階段前，系統不應處理任何真實金錢交易。**

### 任務清單

#### 1.1 移除硬編碼帳密 *(0.5 天)*
- 從 `index-BEszYoPY.js` 主套件中移除 `bfplus / plus` 硬編碼檢查
- 從 Transactions 與 CashSettlement 模組移除 `"0517"` 管理員密碼
- **驗收**：grep 整個 src/ 目錄無任何明文密碼

#### 1.2 部署 Firebase Authentication *(2 天)*
- 在 Firebase Console 啟用 Email/Password 認證提供者
- 為每位現有員工建立帳號 (使用初始隨機密碼，要求首次登入更改)
- 整合 `signInWithEmailAndPassword` 至登入畫面
- 移除 `signInAnonymously` 與 `sessionStorage.bf_auth` 邏輯
- **依賴**：Firebase Admin SDK 用於批次建立帳號
- **驗收**：登入需要真實的 Firebase Auth uid

#### 1.3 角色權限控制 (RBAC) *(2 天)*
- 撰寫 Cloud Function `setUserRole(uid, role)` 設定 custom claims
- 角色：`admin`, `manager`, `cashier`
- 客戶端 `auth.js` 工具模組讀取 token claims
- 所有破壞性 UI 操作（刪除、編輯、儲值金調整）增加 `hasPermission()` 檢查
- **驗收**：以 cashier 身份登入時，編輯/刪除按鈕不可見或被停用

#### 1.4 更新 Firestore Security Rules *(1 天)*
- 部署 `firestore.rules` (移除 2025/12/27 過期日期)
- 規則使用 `request.auth.token.role` 進行存取控制
- 預設拒絕所有未認證請求
- **驗收**：未認證使用者透過 REST API 嘗試讀取會收到 403

#### 1.5 替換客戶端 API 金鑰管理 *(0.5 天)*
- 將 Firebase 配置移至 `import.meta.env.VITE_FIREBASE_*` 環境變數
- 更新 Vercel 部署設定加入環境變數
- 雖然 Firebase API 金鑰本身可公開，但結合 RBAC 後，金鑰外洩不再是漏洞
- **驗收**：套件中找不到任何硬編碼 API 金鑰常數

### 階段風險
- **登入流程改變**會影響所有現有使用者 — 必須在維護時段執行，並提前通知
- **意外鎖定**：建議保留一個 emergency admin 帳號，並另外備份 Firebase Console 存取權

### 階段交付物
- `src/services/authService.js`
- `src/utils/auth.js`
- `firestore.rules`
- `src/config/firebase.js`
- 員工帳號清單與初始密碼分發 SOP

---

## 第二階段：財務正確性修復（2–3 週）

### 目標
確保每一筆金額計算都是精確且正確的，並防止資料競態。

### 任務清單

#### 2.1 整數分計算貨幣 *(3 天)*
- 部署 `src/utils/currency.js` (toCents, toDollars, formatCurrency, calculateSubtotal, etc.)
- 重構 POS、Transactions、reportGenerator 三個模組改用整數分
- 所有顯示值使用 `formatCurrency()`
- **驗收**：JavaScript 主控台執行 `0.1 + 0.2` 仍會產生 0.30000... 但系統內所有金額皆為整數

#### 2.2 結帳原子性 (Batch Write) *(3 天)*
- 撰寫 `transactionService.processCheckout()` 使用 Firestore `runTransaction`
- 在單一原子操作中：
  1. 驗證庫存
  2. 驗證儲值金餘額
  3. 寫入交易記錄
  4. 扣減產品庫存
  5. 扣減客戶儲值金
  6. 寫入稽核記錄
- **驗收**：拔除網路後嘗試結帳，網路恢復後資料應一致 (要嘛全部成功，要嘛全部失敗)

#### 2.3 防止重複提交 *(0.5 天)*
- 結帳按鈕加入 `isProcessing` 狀態
- 處理中時 disabled + 顯示 spinner
- **驗收**：快速連續點擊確認按鈕只會產生一筆交易

#### 2.4 日結時間範圍改為手動選擇 *(1 天)*
- 移除班次 (Shift) 概念，CashSettlement 由使用者手動選擇起訖時間 + 市集
- 修復現金對帳公式以包含退款與作廢交易
- **驗收**：選定任一時段，結算僅包含該時段且未作廢的交易

#### 2.5 資料遷移：修正歷史交易金額 *(2 天)*
- 執行 `migrations/001_add_audit_log.js` 建立 auditLog 集合
- 執行 `migrations/002_fix_transaction_amounts.js --dry-run` 預覽差異
- 確認後執行正式遷移
- 將所有變更記錄至 auditLog
- **驗收**：所有歷史交易具備 `subtotalCents`, `totalCents`, `outstandingCents`, `orderValueCents`, `amountPaidCents` 欄位

#### 2.6 折扣重新計算 *(0.5 天)*
- 修復 Transactions 編輯時使用過期未付餘額的 bug
- 任何欄位變動都從零開始重算所有衍生值
- **驗收**：編輯折扣後，總額正確反映變更，而非疊加錯誤值

#### 2.7 報表篩選一致性 *(0.5 天)*
- 將 CSV 下載與 Drive 上傳的篩選邏輯抽至 `buildExportFilters()`
- 兩個路徑使用相同的篩選器
- **驗收**：相同日期範圍下，下載與上傳的資料筆數相同

### 階段風險
- **資料遷移無法復原** — 必須事先完整備份 Firestore
- **歷史金額變動**可能影響稅務報表 — 應與會計協調

### 階段交付物
- `src/utils/currency.js`
- `src/services/transactionService.js` (含 processCheckout)
- `migrations/001_add_audit_log.js`
- `migrations/002_fix_transaction_amounts.js`
- 修正前後的金額差異報告

---

## 第三階段：核心功能補全（3–4 週）

### 目標
補齊一個正規 POS 系統應有的關鍵功能。

### 任務清單

#### 3.1 作廢交易 (Void) *(2 天)*
- `transactionService.voidTransaction(id, reason)` 軟刪除（標記 status='voided'）
- 自動回補庫存
- 自動回補儲值金
- 報表自動排除已作廢交易
- **驗收**：作廢一筆交易後，相關產品庫存應增加，客戶儲值金應恢復

#### 3.2 退款交易 (Refund) *(3 天)*
- 支援部分退款 (選擇要退的項目)
- 建立負金額的關聯交易（不是修改原交易）
- 退款金額以儲值金或現金返還
- 庫存對應商品回補
- **驗收**：退款後原交易仍可查詢，新建一筆 type='refund' 的關聯交易

#### 3.3 分拆付款 (Split Payment) *(3 天)*
- 結帳 UI 支援多個付款方式
- 例如：$300 現金 + $200 信用卡
- 每個付款方式記錄為交易子記錄
- **驗收**：可建立一筆使用兩種以上付款方式的交易

#### 3.4 完整稽核日誌 *(2 天)*
- 部署 `src/utils/audit.js`
- 所有 CRUD 操作呼叫 `logAudit()`
- 稽核日誌查詢介面 (僅 admin 可見)
- 篩選：日期、操作類型、員工
- **驗收**：管理員刪除一筆交易後，可在稽核日誌中找到對應記錄

#### 3.5 離線交易佇列 *(4 天)*
- 使用 IndexedDB 暫存離線交易
- 網路恢復時自動同步
- UI 顯示待同步交易數量
- 衝突解決：本地優先，但提示使用者
- **驗收**：拔除網路完成結帳，恢復網路後交易自動上傳至 Firestore

### 階段風險
- **退款邏輯**容易產生會計爭議 — 需與業務確認金額流向
- **離線同步**容易產生資料衝突 — 需要充分測試

### 階段交付物
- `src/services/transactionService.js` (擴充 voidTransaction, refundTransaction, splitPayment)
- `src/components/Transactions/Transactions.jsx` (新增 void/refund 按鈕)
- `src/components/AuditLog/AuditLog.jsx` (新介面)
- `src/services/offlineQueue.js`

---

## 第四階段：效能優化（2–3 週）

### 目標
減少初次載入時間、降低 Firebase 計費，並改善大資料量下的響應速度。

### 任務清單

#### 4.1 Firestore 查詢層分頁 *(3 天)*
- Transactions、Customers、Inventory 改用 cursor-based 分頁
- 預設只載入近 30 天交易
- 移除 `getTransactions()` 的全量載入
- **驗收**：首次載入交易頁面只發出單一 Firestore 查詢

#### 4.2 移除未使用的打包代碼 *(2 天)*
- 移除 Gemini SDK (空殼功能 ~25KB)
- Recharts tree-shaking：只 import `BarChart` 而非整個 library
- 移除未使用的 EmailJS import
- **驗收**：bundle size 減少至少 30%

#### 4.3 編譯時 Tailwind *(1 天)*
- 移除 `<script src="https://cdn.tailwindcss.com">`
- 改用 Vite 的 `@tailwindcss/vite` 外掛
- 設定 PurgeCSS
- **驗收**：CSS bundle 從 ~300KB 降至 <50KB

#### 4.4 虛擬滾動 *(2 天)*
- 為 Inventory 與 Transactions 列表加入 `react-window`
- 大於 100 項時啟用
- **驗收**：1000 個產品時滾動仍然流暢

#### 4.5 PDF 生成優化 *(2 天)*
- 移除 html2canvas 改用 jsPDF 原生 API
- 收據生成時間從 3+ 秒降至 <1 秒
- **驗收**：生成 PDF 不再阻塞 UI

#### 4.6 N+1 查詢修復 *(0.5 天)*
- 將 `markets.find(m => m.id === id)` 改為 `marketMap.get(id)`
- staffMap, customerMap 同樣處理
- **驗收**：渲染 1000 筆交易列表的時間 <500ms

### 階段交付物
- 更新後的 `vite.config.js`
- 更新後的 `package.json`
- 性能基準測試報告 (修復前後對比)

---

## 第五階段：品質提升（2–3 週）

### 目標
提升使用者體驗與長期可維護性。

### 任務清單

#### 5.1 替換 alert/confirm/prompt *(2 天)*
- 部署 `src/components/common/Toast.jsx` 與 `ConfirmDialog.jsx`
- 全域搜尋並替換所有 `window.alert`, `window.confirm`, `window.prompt`
- **驗收**：grep 結果為零

#### 5.2 鍵盤快捷鍵 *(1 天)*
- POS 結帳：F2
- 搜尋產品：/
- 關閉 Modal：Escape
- 確認對話框：Enter
- **驗收**：收銀員可以全程不用滑鼠完成一筆交易

#### 5.3 觸控裝置 UI *(2 天)*
- 移除所有 `opacity-0 group-hover:opacity-100`
- 操作按鈕始終可見
- 觸控目標 ≥ 44px
- **驗收**：iPad 上所有按鈕可點擊

#### 5.4 完整輸入驗證 *(2 天)*
- 部署 `src/utils/validation.js` 至所有表單
- 客戶端驗證 + Firestore Security Rules 驗證
- **驗收**：透過 DevTools 嘗試送出負價格產品會被 Firestore 拒絕

#### 5.5 客戶 PII 加密 *(3 天)*
- 客戶電話、電郵、地址使用 Firebase Cloud Function 在伺服器端加密
- 客戶端解密需要額外的 token 權限
- **驗收**：未授權使用者直接查 Firestore 看不到明文 PII

#### 5.6 全面錯誤處理 *(1 天)*
- 所有 `Promise.all` 改為 `Promise.allSettled`
- React Error Boundary 包覆每個路由
- 錯誤上報至 Sentry 或類似服務
- **驗收**：單一 API 失敗不會導致整個頁面變白

### 階段交付物
- 更新後的所有 component
- `src/components/common/Toast.jsx`
- `src/components/common/ConfirmDialog.jsx`
- 錯誤處理 SOP

---

## 階段間相依關係

```
第一階段 (安全) ─┐
                ├──> 第二階段 (財務) ──> 第三階段 (功能)
                │                              │
                └──> 第四階段 (效能) ────────────┘
                              │
                              └──> 第五階段 (品質)
```

- 第一階段是所有後續工作的前置條件 (角色權限是基礎)
- 第二與第四階段可以平行進行 (不同人員)
- 第三階段必須在第二階段之後 (需要原子性結帳)
- 第五階段持續到專案結束 (持續品質改進)

---

## 風險管理矩陣

| 風險 | 機率 | 影響 | 緩解措施 |
|---|---|---|---|
| 員工不會新登入流程 | 高 | 中 | 第一階段完成前進行員工培訓 |
| 資料遷移破壞歷史記錄 | 中 | 高 | 完整 Firestore 備份 + dry-run + 階段性回滾 |
| 效能優化引入新 bug | 中 | 中 | 完整的 E2E 測試套件，每個 PR 必須通過 |
| 離線同步衝突 | 高 | 中 | 衝突解決 UI + 詳細衝突日誌 |
| 第三方服務 (Firebase, EmailJS) 故障 | 低 | 高 | 實作熔斷器 + 離線降級模式 |

---

## 驗收標準總覽

完成所有五個階段後，系統應滿足：

- ✅ 無任何硬編碼憑證
- ✅ 所有金額計算精確到分
- ✅ 結帳是原子性操作 (要嘛成功要嘛失敗)
- ✅ 完整的稽核日誌追溯所有變更
- ✅ 角色權限控制 (admin/manager/cashier)
- ✅ 支援作廢、退款、分拆付款
- ✅ 離線交易自動排隊與同步
- ✅ 載入時間 < 2 秒 (3G 網速)
- ✅ 所有破壞性操作有確認對話框
- ✅ 所有錯誤訊息對使用者友善 (不洩漏堆疊追蹤)
- ✅ 完整的 E2E 測試覆蓋核心流程

---

## 後續維護建議

1. **每月安全審計** — 檢查是否有新的硬編碼或漏洞引入
2. **季度資料一致性檢查** — 比對 transactions 與 auditLog 是否同步
3. **每年滲透測試** — 委託第三方進行
4. **持續監控**：
   - Firestore 讀寫量
   - 認證失敗率
   - 結帳失敗率
   - PDF 生成時間

---

*本文件最後更新：2026-04-06*
