/**
 * 設定服務 (Settings Service)
 *
 * 管理市集、員工、報表設定、備份/還原。
 * - 所有寫入操作僅限 admin 角色
 * - 備份還原使用 validateBackupData 驗證（修 C8）
 * - 寫入操作同步寫入 auditLog
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  orderBy,
  Timestamp,
} from 'firebase/firestore';
import { db } from '../config/firebase.js';
import { requireAuth, getUserRole } from './authService.js';
import { validateBackupData } from '../utils/validation.js';

// ==================================================================
// 市集 CRUD
// ==================================================================

/**
 * 取得所有市集
 * @returns {Promise<Array<object>>}
 */
export async function getMarkets() {
  requireAuth();
  const snapshot = await getDocs(
    query(collection(db, 'markets'), orderBy('name', 'asc'))
  );
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * 儲存市集（新增或更新）
 * @param {object} market - { id?, name, address?, ... }
 * @returns {Promise<object>} 儲存後的紀錄
 */
export async function saveMarket(market) {
  requireAuth();
  await requireAdmin();

  if (!market.name?.trim()) throw new Error('市集名稱為必填。');

  const id = market.id || doc(collection(db, 'markets')).id;
  const now = Timestamp.now();

  const data = {
    ...market,
    id,
    name: market.name.trim(),
    updatedAt: now,
  };

  if (!market.id) {
    data.createdAt = now;
  }

  const batch = writeBatch(db);
  batch.set(doc(db, 'markets', id), data, { merge: true });

  batch.set(doc(collection(db, 'auditLog')), {
    action: 'SETTINGS_CHANGED',
    targetId: id,
    uid: 'admin',
    details: { type: 'market', operation: market.id ? 'update' : 'create', name: data.name },
    timestamp: now,
  });

  await batch.commit();
  return data;
}

/**
 * 刪除市集
 * @param {string} marketId
 * @returns {Promise<void>}
 */
export async function deleteMarket(marketId) {
  requireAuth();
  await requireAdmin();
  if (!marketId) throw new Error('缺少市集 ID。');

  const batch = writeBatch(db);

  batch.set(doc(collection(db, 'auditLog')), {
    action: 'SETTINGS_CHANGED',
    targetId: marketId,
    uid: 'admin',
    details: { type: 'market', operation: 'delete' },
    timestamp: Timestamp.now(),
  });

  batch.delete(doc(db, 'markets', marketId));
  await batch.commit();
}

// ==================================================================
// 員工 CRUD
// ==================================================================

/**
 * 取得所有員工
 * @returns {Promise<Array<object>>}
 */
export async function getStaff() {
  requireAuth();
  const snapshot = await getDocs(
    query(collection(db, 'staff'), orderBy('name', 'asc'))
  );
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * 儲存員工（新增或更新）
 * @param {object} staffMember - { id?, name, role?, ... }
 * @returns {Promise<object>}
 */
export async function saveStaff(staffMember) {
  requireAuth();
  await requireAdmin();

  if (!staffMember.name?.trim()) throw new Error('員工名稱為必填。');

  const id = staffMember.id || doc(collection(db, 'staff')).id;
  const now = Timestamp.now();

  const data = {
    ...staffMember,
    id,
    name: staffMember.name.trim(),
    updatedAt: now,
  };

  if (!staffMember.id) {
    data.createdAt = now;
  }

  const batch = writeBatch(db);
  batch.set(doc(db, 'staff', id), data, { merge: true });

  batch.set(doc(collection(db, 'auditLog')), {
    action: 'SETTINGS_CHANGED',
    targetId: id,
    uid: 'admin',
    details: { type: 'staff', operation: staffMember.id ? 'update' : 'create', name: data.name },
    timestamp: now,
  });

  await batch.commit();
  return data;
}

/**
 * 刪除員工
 * @param {string} staffId
 * @returns {Promise<void>}
 */
export async function deleteStaff(staffId) {
  requireAuth();
  await requireAdmin();
  if (!staffId) throw new Error('缺少員工 ID。');

  const batch = writeBatch(db);

  batch.set(doc(collection(db, 'auditLog')), {
    action: 'SETTINGS_CHANGED',
    targetId: staffId,
    uid: 'admin',
    details: { type: 'staff', operation: 'delete' },
    timestamp: Timestamp.now(),
  });

  batch.delete(doc(db, 'staff', staffId));
  await batch.commit();
}

// ==================================================================
// 報表設定
// ==================================================================

const REPORT_CONFIG_DOC = 'reportConfig';

/**
 * 取得報表設定
 * @returns {Promise<object>}
 */
export async function getReportConfig() {
  requireAuth();
  const snap = await getDoc(doc(db, 'config', REPORT_CONFIG_DOC));
  return snap.exists()
    ? snap.data()
    : { driveUploadEnabled: false, driveUrl: '', autoUpload: false };
}

/**
 * 儲存報表設定
 * @param {object} config
 * @returns {Promise<void>}
 */
export async function saveReportConfig(config) {
  requireAuth();
  await requireAdmin();

  // 驗證 Google Drive URL（若有提供）
  if (config.driveUrl && !/^https:\/\//.test(config.driveUrl)) {
    throw new Error('Google Drive URL 必須以 https:// 開頭。');
  }

  const batch = writeBatch(db);

  batch.set(doc(db, 'config', REPORT_CONFIG_DOC), {
    ...config,
    updatedAt: Timestamp.now(),
  });

  batch.set(doc(collection(db, 'auditLog')), {
    action: 'SETTINGS_CHANGED',
    targetId: REPORT_CONFIG_DOC,
    uid: 'admin',
    details: { type: 'reportConfig' },
    timestamp: Timestamp.now(),
  });

  await batch.commit();
}

// ==================================================================
// 備份與還原（C8 修復：使用 validateBackupData）
// ==================================================================

/** 可備份的集合名稱 */
const BACKUP_COLLECTIONS = [
  'products',
  'customers',
  'transactions',
  'markets',
  'staff',
  'categories',
  'paymentMethods',
  'discountRules',
  'config',
];

/**
 * 匯出完整備份
 * @returns {Promise<object>} 備份資料
 */
export async function exportFullBackup() {
  requireAuth();
  await requireAdmin();

  const backup = {
    version: 2,
    exportedAt: new Date().toISOString(),
    collections: {},
  };

  for (const name of BACKUP_COLLECTIONS) {
    const snapshot = await getDocs(collection(db, name));
    backup.collections[name] = snapshot.docs.map((d) => ({
      id: d.id,
      ...d.data(),
    }));
  }

  return backup;
}

/**
 * 還原完整備份
 * @param {object} data - 備份資料
 * @returns {Promise<{restored: number, skipped: number}>}
 */
export async function restoreFullBackup(data) {
  requireAuth();
  await requireAdmin();

  // C8 修復：驗證備份資料結構
  const validation = validateBackupData(data);
  if (!validation.valid) {
    throw new Error(`備份資料無效：${validation.errors.join('; ')}`);
  }

  let restored = 0;
  let skipped = 0;

  // 逐集合寫入（Firestore batch 上限 500 次操作）
  for (const [colName, docs] of Object.entries(data.collections || {})) {
    if (!BACKUP_COLLECTIONS.includes(colName)) {
      skipped += (docs || []).length;
      continue;
    }

    const items = docs || [];
    // 分批寫入，每批最多 400（留 100 給 auditLog）
    for (let i = 0; i < items.length; i += 400) {
      const chunk = items.slice(i, i + 400);
      const batch = writeBatch(db);

      for (const item of chunk) {
        const docId = item.id || doc(collection(db, colName)).id;
        const { id, ...rest } = item;
        batch.set(doc(db, colName, docId), rest, { merge: true });
        restored++;
      }

      await batch.commit();
    }
  }

  // 寫入稽核日誌
  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'auditLog')), {
    action: 'BACKUP_RESTORED',
    targetId: 'full_backup',
    uid: 'admin',
    details: { restored, skipped, exportedAt: data.exportedAt },
    timestamp: Timestamp.now(),
  });
  await batch.commit();

  return { restored, skipped };
}

// ==================================================================
// 內部工具
// ==================================================================

/**
 * 要求 admin 角色，否則拋出錯誤
 */
async function requireAdmin() {
  const role = await getUserRole();
  if (role !== 'admin') {
    throw new Error('權限不足：此操作僅限管理員。');
  }
}
