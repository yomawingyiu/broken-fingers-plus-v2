/**
 * BROKEN FINGERS PLUS v2 - 審計日誌工具模組
 *
 * 修正問題：系統無任何操作審計記錄
 * 解決方案：所有關鍵操作寫入 Firestore auditLog 集合，記錄操作前後狀態
 *
 * @module audit
 */

import {
  collection,
  addDoc,
  query,
  where,
  orderBy,
  getDocs,
  Timestamp,
  limit,
} from 'firebase/firestore';

/**
 * 審計操作類型常量
 * @readonly
 * @enum {string}
 */
export const ACTION_TYPES = Object.freeze({
  PRODUCT_CREATED: 'PRODUCT_CREATED',
  PRODUCT_UPDATED: 'PRODUCT_UPDATED',
  PRODUCT_DELETED: 'PRODUCT_DELETED',
  TRANSACTION_CREATED: 'TRANSACTION_CREATED',
  TRANSACTION_EDITED: 'TRANSACTION_EDITED',
  TRANSACTION_DELETED: 'TRANSACTION_DELETED',
  TRANSACTION_VOIDED: 'TRANSACTION_VOIDED',
  CREDIT_ADJUSTED: 'CREDIT_ADJUSTED',
  SETTLEMENT_GENERATED: 'SETTLEMENT_GENERATED',
  BACKUP_RESTORED: 'BACKUP_RESTORED',
  SETTINGS_CHANGED: 'SETTINGS_CHANGED',
});

/** 所有有效操作類型集合（用於驗證） */
const VALID_ACTIONS = new Set(Object.values(ACTION_TYPES));

/** Firestore 審計日誌集合名稱 */
const AUDIT_COLLECTION = 'auditLog';

/** 查詢結果預設上限 */
const DEFAULT_QUERY_LIMIT = 200;

/**
 * 寫入審計記錄
 *
 * @param {string} action - 操作類型（見 ACTION_TYPES）
 * @param {Object} details - 操作詳情
 * @param {*} [details.before] - 操作前的資料快照
 * @param {*} [details.after] - 操作後的資料快照
 * @param {string} [details.targetId] - 被操作物件的 ID
 * @param {string} [details.targetType] - 被操作物件的類型（product / transaction / customer 等）
 * @param {string} [details.reason] - 操作原因（如適用）
 * @param {Object} context - 操作上下文
 * @param {string} context.staffId - 執行操作的員工 ID
 * @param {string} [context.marketId] - 所屬市集 ID
 * @param {import('firebase/firestore').Firestore} context.db - Firestore 實例
 * @returns {Promise<string>} 新審計記錄的文件 ID
 * @throws {Error} 如果操作類型無效或缺少必要參數
 */
export async function logAudit(action, details = {}, context = {}) {
  // 驗證操作類型
  if (!VALID_ACTIONS.has(action)) {
    throw new Error(`無效的審計操作類型：${action}`);
  }

  const { staffId, marketId, db } = context;

  if (!staffId) {
    throw new Error('審計記錄必須包含員工 ID (staffId)');
  }
  if (!db) {
    throw new Error('審計記錄需要 Firestore 實例 (db)');
  }

  const auditRecord = {
    action,
    timestamp: Timestamp.now(),
    staffId,
    marketId: marketId || null,
    details: {
      before: details.before ?? null,
      after: details.after ?? null,
      targetId: details.targetId ?? null,
      targetType: details.targetType ?? null,
      reason: details.reason ?? null,
      ...stripInternalFields(details),
    },
  };

  try {
    const docRef = await addDoc(collection(db, AUDIT_COLLECTION), auditRecord);
    return docRef.id;
  } catch (error) {
    // 審計失敗不應中斷業務流程，但必須記錄錯誤
    console.error('[審計日誌] 寫入失敗：', error);
    throw new Error(`審計日誌寫入失敗：${error.message}`);
  }
}

/**
 * 查詢審計日誌
 *
 * @param {Object} filters - 查詢篩選條件
 * @param {Date} [filters.startDate] - 開始日期
 * @param {Date} [filters.endDate] - 結束日期
 * @param {string} [filters.action] - 操作類型篩選
 * @param {string} [filters.staffId] - 員工 ID 篩選
 * @param {string} [filters.marketId] - 市集 ID 篩選
 * @param {string} [filters.targetId] - 目標物件 ID 篩選
 * @param {number} [filters.maxResults] - 最大結果數
 * @param {import('firebase/firestore').Firestore} filters.db - Firestore 實例
 * @returns {Promise<Array<Object>>} 審計記錄列表
 */
export async function getAuditLog(filters = {}) {
  const { db, startDate, endDate, action, staffId, marketId, targetId, maxResults } = filters;

  if (!db) {
    throw new Error('查詢審計日誌需要 Firestore 實例 (db)');
  }

  const constraints = [];

  // 日期範圍篩選
  if (startDate instanceof Date) {
    constraints.push(where('timestamp', '>=', Timestamp.fromDate(startDate)));
  }
  if (endDate instanceof Date) {
    constraints.push(where('timestamp', '<=', Timestamp.fromDate(endDate)));
  }

  // 操作類型篩選
  if (action) {
    if (!VALID_ACTIONS.has(action)) {
      throw new Error(`無效的審計操作類型篩選：${action}`);
    }
    constraints.push(where('action', '==', action));
  }

  // 員工篩選
  if (staffId) {
    constraints.push(where('staffId', '==', staffId));
  }

  // 市集篩選
  if (marketId) {
    constraints.push(where('marketId', '==', marketId));
  }

  // 目標物件篩選
  if (targetId) {
    constraints.push(where('details.targetId', '==', targetId));
  }

  // 排序與限制
  constraints.push(orderBy('timestamp', 'desc'));
  constraints.push(limit(maxResults || DEFAULT_QUERY_LIMIT));

  try {
    const q = query(collection(db, AUDIT_COLLECTION), ...constraints);
    const snapshot = await getDocs(q);

    return snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
      // 將 Firestore Timestamp 轉換為 ISO 字串方便前端使用
      timestamp: doc.data().timestamp?.toDate?.()?.toISOString() ?? null,
    }));
  } catch (error) {
    console.error('[審計日誌] 查詢失敗：', error);
    throw new Error(`審計日誌查詢失敗：${error.message}`);
  }
}

/**
 * 移除 details 中的內部欄位，避免重複儲存
 * @param {Object} details - 原始詳情物件
 * @returns {Object} 清理後的額外欄位
 * @private
 */
function stripInternalFields(details) {
  const { before, after, targetId, targetType, reason, ...extra } = details;
  return extra;
}
