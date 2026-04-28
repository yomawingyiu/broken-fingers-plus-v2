# BROKEN FINGERS PLUS — v2 修復專案

> 針對原 BROKEN FINGERS PLUS POS 系統的安全與正確性修復重構。

## 專案內容

本目錄包含對原系統 40 個審計問題的修復程式碼，分為以下部分：

### 1. 工具模組 (`src/utils/`)
- `currency.js` — 整數分貨幣計算 (修復 C4)
- `validation.js` — 完整輸入驗證 (修復 M7-M9, C8)
- `audit.js` — 稽核日誌 (修復 H7)
- `csv.js` — CSV 注入防護 (修復 H5)
- `auth.js` — 角色權限控制 (修復 C1, C2, M1)

### 2. Firebase 設定
- `firestore.rules` — 修復過期的安全規則 (C3)
- `firestore.indexes.json` — 複合索引
- `src/config/firebase.js` — 環境變數配置

### 3. 服務層 (`src/services/`)
- `authService.js` — Firebase Auth + RBAC
- `transactionService.js` — 原子性結帳、作廢、退款 (C5, C6, C7, H8)
- `productService.js` — 商品 CRUD、庫存管理、分類/市集/員工查詢
- `customerService.js` — 客戶 CRUD、儲值金原子操作 (C6)
- `settingsService.js` — 市集/員工設定、報表設定、備份還原 (C8)
- `reportService.js` — 收據 PDF、日結結算報表 PDF

### 4. UI 元件 (`src/components/`)
- `POS/POS.jsx` — 修復的收銀畫面
- `Inventory/Inventory.jsx` — 修復的庫存管理
- `Transactions/Transactions.jsx` — 修復的交易記錄
- `CashSettlement/CashSettlement.jsx` — 修復的日結 (H1)
- `Customers/Customers.jsx` — 修復的客戶管理
- `CustomOrders/CustomOrders.jsx` — 修復的訂單跟進
- `Settings/Settings.jsx` — 修復的設定
- `common/Toast.jsx` — 取代 alert()
- `common/ConfirmDialog.jsx` — 取代 confirm()

### 5. 資料遷移 (`migrations/`)
- `001_add_audit_log.js` — 建立稽核集合
- `002_fix_transaction_amounts.js` — 整數分轉換歷史資料

### 6. 文件 (`docs/`)
- `ROADMAP.md` — 五階段實作路線圖

## 修復對應表

| 原問題編號 | 嚴重度 | 修復檔案 |
|---|---|---|
| C1 帳密硬編碼 | 🔴 | `services/authService.js` |
| C2 管理員密碼硬編碼 | 🔴 | `utils/auth.js` + 所有 component |
| C3 Firebase 規則過期 | 🔴 | `firestore.rules` |
| C4 浮點數貨幣 | 🔴 | `utils/currency.js` |
| C5 結帳未扣庫存 | 🔴 | `services/transactionService.js` |
| C6 儲值金競態 | 🔴 | `services/transactionService.js` |
| C7 重複提交 | 🔴 | `components/POS/POS.jsx` |
| C8 備份還原無驗證 | 🔴 | `utils/validation.js` + Settings.jsx |
| H1 日結時間範圍 | 🟠 | `components/CashSettlement/CashSettlement.jsx` |
| H2 全量載入資料 | 🟠 | 所有 service + component (Firestore 分頁) |
| H3 折扣計算過期值 | 🟠 | `components/Transactions/Transactions.jsx` |
| H4 收據/日結金額不一致 | 🟠 | `migrations/002_fix_transaction_amounts.js` |
| H5 CSV 注入 | 🟠 | `utils/csv.js` |
| H6 報表篩選不一致 | 🟠 | `components/Transactions/Transactions.jsx` |
| H7 無稽核追蹤 | 🟠 | `utils/audit.js` |
| H8 無作廢/退款 | 🟠 | `services/transactionService.js` |
| M1-M14 中等問題 | 🟡 | 各 component 中修復 |
| L1-L10 低等問題 | 🟢 | 在效能與品質階段處理 |

## 部署步驟

1. **環境變數設定**
   ```bash
   cp .env.example .env.local
   # 編輯 .env.local 填入 VITE_FIREBASE_* 變數
   ```

2. **安裝依賴**
   ```bash
   npm install
   ```

3. **部署 Firestore 規則與索引**
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes
   ```

4. **執行資料遷移**
   ```bash
   node migrations/001_add_audit_log.js
   node migrations/002_fix_transaction_amounts.js --dry-run
   # 確認 dry-run 結果後
   node migrations/002_fix_transaction_amounts.js
   ```

5. **建立員工帳號** (透過 Firebase Console 或 Cloud Function)

6. **建置與部署**
   ```bash
   npm run build
   vercel --prod
   ```

## 注意事項

- ⚠️ 第一階段完成前不應處理真實金錢交易
- ⚠️ 執行遷移前必須完整備份 Firestore
- ⚠️ 員工帳號的初始密碼應透過安全管道分發
- ✅ 所有 service 檔案已實作完成

詳見 `docs/ROADMAP.md` 的完整實作計畫。
