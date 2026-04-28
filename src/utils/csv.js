/**
 * BROKEN FINGERS PLUS v2 - CSV 匯出工具模組
 *
 * 修正問題：CSV 注入漏洞（formula injection）
 * 解決方案：所有欄位值進行轉義處理，防止公式注入攻擊
 *
 * @module csv
 */

import { toDollars, formatCurrency } from './currency.js';

/** UTF-8 BOM 標記（讓 Excel 正確識別 UTF-8 編碼） */
const UTF8_BOM = '\uFEFF';

/** 可觸發公式的危險起始字元 */
const FORMULA_TRIGGER_CHARS = new Set(['=', '+', '-', '@', '\t', '\r']);

/**
 * 清理 CSV 欄位值，防止 CSV 注入攻擊
 *
 * 處理邏輯：
 * 1. 將值轉為字串
 * 2. 轉義雙引號（" → ""）
 * 3. 如果首字元為公式觸發字元（=, +, -, @, Tab, CR），在前方加上單引號
 * 4. 用雙引號包裹整個欄位
 *
 * @param {*} value - 欄位值
 * @returns {string} 已清理的欄位值
 */
export function sanitizeCsvField(value) {
  if (value === null || value === undefined) {
    return '""';
  }

  let str = String(value);

  // 轉義雙引號
  str = str.replace(/"/g, '""');

  // 防止公式注入：如果首字元為危險字元，加上單引號前綴
  if (str.length > 0 && FORMULA_TRIGGER_CHARS.has(str[0])) {
    str = "'" + str;
  }

  // 用雙引號包裹
  return `"${str}"`;
}

/**
 * 生成一行 CSV 資料
 * @param {Array<*>} fields - 欄位值陣列
 * @returns {string} CSV 行字串
 */
export function generateCsvRow(fields) {
  if (!Array.isArray(fields)) {
    throw new Error('欄位必須為陣列');
  }
  return fields.map(sanitizeCsvField).join(',');
}

/**
 * 生成完整 CSV 內容（含 UTF-8 BOM）
 * @param {string[]} headers - 欄位標題
 * @param {Array<Array<*>>} rows - 資料行
 * @returns {string} 完整 CSV 字串（含 BOM）
 */
export function generateCsv(headers, rows) {
  if (!Array.isArray(headers) || headers.length === 0) {
    throw new Error('CSV 標題不可為空');
  }
  if (!Array.isArray(rows)) {
    throw new Error('CSV 資料行必須為陣列');
  }

  const lines = [
    generateCsvRow(headers),
    ...rows.map((row) => generateCsvRow(row)),
  ];

  return UTF8_BOM + lines.join('\r\n') + '\r\n';
}

/**
 * 匯出交易記錄為 CSV
 *
 * 統一下載與上傳路徑的篩選邏輯，確保兩者使用相同的過濾條件
 *
 * @param {Array<Object>} transactions - 交易記錄列表
 * @param {Object} [filters={}] - 篩選條件
 * @param {Date} [filters.startDate] - 開始日期
 * @param {Date} [filters.endDate] - 結束日期
 * @param {string} [filters.marketId] - 市集 ID
 * @param {string} [filters.paymentMethod] - 付款方式
 * @returns {string} CSV 字串
 */
export function exportTransactionsCsv(transactions, filters = {}) {
  if (!Array.isArray(transactions)) {
    throw new Error('交易記錄必須為陣列');
  }

  const filtered = applyTransactionFilters(transactions, filters);

  const headers = [
    '交易編號',
    '日期',
    '市集',
    '客戶',
    '商品明細',
    '小計 (HKD)',
    '折扣 (HKD)',
    '總計 (HKD)',
    '已付金額 (HKD)',
    '未付餘額 (HKD)',
    '付款方式',
    '狀態',
    '備註',
  ];

  const rows = filtered.map((t) => [
    t.id || '',
    formatTransactionDate(t.date || t.createdAt),
    t.marketName || t.marketId || '',
    t.customerName || t.customerId || '',
    formatItemsSummary(t.items),
    formatAmount(t.subtotalCents),
    formatAmount(t.discountCents || 0),
    formatAmount(t.totalCents),
    formatAmount(t.paidCents || 0),
    formatAmount(t.outstandingCents || 0),
    t.paymentMethod || '',
    t.status || 'completed',
    t.notes || '',
  ]);

  return generateCsv(headers, rows);
}

/**
 * 套用交易篩選條件（下載與上傳共用邏輯）
 * @param {Array<Object>} transactions - 交易記錄
 * @param {Object} filters - 篩選條件
 * @returns {Array<Object>} 篩選後的交易記錄
 * @private
 */
function applyTransactionFilters(transactions, filters) {
  let result = [...transactions];

  // 日期範圍篩選
  if (filters.startDate instanceof Date) {
    const start = filters.startDate.getTime();
    result = result.filter((t) => {
      const date = parseTransactionDate(t.date || t.createdAt);
      return date && date.getTime() >= start;
    });
  }
  if (filters.endDate instanceof Date) {
    const end = filters.endDate.getTime();
    result = result.filter((t) => {
      const date = parseTransactionDate(t.date || t.createdAt);
      return date && date.getTime() <= end;
    });
  }

  // 市集篩選
  if (filters.marketId) {
    result = result.filter(
      (t) => t.marketId === filters.marketId
    );
  }

  // 付款方式篩選
  if (filters.paymentMethod) {
    result = result.filter(
      (t) => t.paymentMethod === filters.paymentMethod
    );
  }

  return result;
}

/**
 * 解析交易日期（支援多種格式）
 * @param {*} value - 日期值
 * @returns {Date|null} 解析後的日期
 * @private
 */
function parseTransactionDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  // Firestore Timestamp
  if (typeof value?.toDate === 'function') return value.toDate();
  // ISO 字串或時間戳
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * 格式化交易日期為可讀字串
 * @param {*} value - 日期值
 * @returns {string} 格式化日期字串
 * @private
 */
function formatTransactionDate(value) {
  const date = parseTransactionDate(value);
  if (!date) return '';
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * 格式化金額（分轉元顯示）
 * @param {number} cents - 分金額
 * @returns {string} 元金額字串
 * @private
 */
function formatAmount(cents) {
  if (typeof cents !== 'number' || !Number.isFinite(cents)) return '0.00';
  return toDollars(cents).toFixed(2);
}

/**
 * 格式化商品明細摘要
 * @param {Array<Object>} items - 商品項目
 * @returns {string} 商品摘要字串
 * @private
 */
function formatItemsSummary(items) {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items
    .map((item) => `${item.name || item.productId || '?'} x${item.quantity || 1}`)
    .join('; ');
}
