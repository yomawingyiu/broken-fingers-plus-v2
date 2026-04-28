/**
 * 客戶服務 (Customer Service)
 *
 * 客戶 CRUD、儲值金管理。
 * - 所有操作前呼叫 requireAuth()
 * - 儲值金以整數（分）儲存
 * - 儲值金調整使用 runTransaction 防止競態條件（修 C6）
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
  runTransaction,
  query,
  where,
  orderBy,
  limit,
  Timestamp,
} from 'firebase/firestore';
import { db } from '../config/firebase.js';
import { requireAuth, getUserRole } from './authService.js';

// ==================================================================
// 客戶 CRUD
// ==================================================================

/**
 * 取得所有客戶
 * @param {object} [filters]
 * @param {number} [filters.maxResults=500]
 * @returns {Promise<Array<object>>}
 */
export async function getCustomers(filters = {}) {
  requireAuth();

  const constraints = [
    orderBy('name', 'asc'),
    limit(filters.maxResults || 500),
  ];

  const q = query(collection(db, 'customers'), ...constraints);
  const snapshot = await getDocs(q);

  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * 以 ID 取得單筆客戶
 * @param {string} customerId
 * @returns {Promise<object|null>}
 */
export async function getCustomerById(customerId) {
  requireAuth();
  if (!customerId) throw new Error('缺少客戶 ID。');

  const snap = await getDoc(doc(db, 'customers', customerId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/**
 * 新增客戶
 * @param {object} customer - { name, phone, email, ... }
 * @returns {Promise<object>} 新增的客戶紀錄
 */
export async function createCustomer(customer) {
  requireAuth();

  if (!customer.name?.trim()) throw new Error('客戶名稱為必填。');

  // 電話格式驗證（香港 8 碼）
  if (customer.phone && !/^\d{8}$/.test(customer.phone)) {
    throw new Error('電話號碼須為 8 位數字（香港格式）。');
  }

  // Email 格式驗證
  if (customer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) {
    throw new Error('電子郵件格式無效。');
  }

  const id = customer.id || doc(collection(db, 'customers')).id;
  const now = Timestamp.now();

  const data = {
    ...customer,
    id,
    name: customer.name.trim(),
    phone: customer.phone || '',
    email: customer.email || '',
    storeCredit: Number.isInteger(customer.storeCredit) ? customer.storeCredit : 0,
    totalSpentCents: 0,
    transactionCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  await setDoc(doc(db, 'customers', id), data);
  return data;
}

/**
 * 更新客戶
 * @param {object} customer - 須包含 id
 * @returns {Promise<void>}
 */
export async function updateCustomer(customer) {
  requireAuth();
  if (!customer.id) throw new Error('缺少客戶 ID。');

  if (customer.phone && !/^\d{8}$/.test(customer.phone)) {
    throw new Error('電話號碼須為 8 位數字（香港格式）。');
  }
  if (customer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) {
    throw new Error('電子郵件格式無效。');
  }

  const ref = doc(db, 'customers', customer.id);
  const updates = { ...customer, updatedAt: Timestamp.now() };
  delete updates.id;

  await updateDoc(ref, updates);
}

/**
 * 刪除客戶
 * @param {string} customerId
 * @returns {Promise<void>}
 */
export async function deleteCustomer(customerId) {
  requireAuth();
  const role = await getUserRole();

  if (role !== 'admin' && role !== 'manager') {
    throw new Error('權限不足：僅經理或管理員可刪除客戶。');
  }

  if (!customerId) throw new Error('缺少客戶 ID。');

  const batch = writeBatch(db);

  batch.set(doc(collection(db, 'auditLog')), {
    action: 'CUSTOMER_DELETED',
    targetId: customerId,
    uid: 'system',
    timestamp: Timestamp.now(),
  });

  batch.delete(doc(db, 'customers', customerId));
  await batch.commit();
}

// ==================================================================
// 儲值金管理（C6 修復：使用 Firestore transaction）
// ==================================================================

/**
 * 調整儲值金 — 使用 runTransaction 防止競態條件
 *
 * @param {string} customerId
 * @param {number} amountCents - 調整金額（正=增加、負=扣除），整數分
 * @param {string} reason - 調整原因
 * @param {string} staffId - 操作人員
 * @returns {Promise<number>} 更新後的儲值金餘額（分）
 */
export async function adjustStoreCredit(customerId, amountCents, reason, staffId) {
  requireAuth();
  const role = await getUserRole();

  if (role !== 'admin' && role !== 'manager') {
    throw new Error('權限不足：僅經理或管理員可調整儲值金。');
  }
  if (!customerId) throw new Error('缺少客戶 ID。');
  if (!Number.isInteger(amountCents) || amountCents === 0) {
    throw new Error('調整金額必須為非零整數（分）。');
  }
  if (!reason?.trim()) throw new Error('調整原因為必填。');

  const newBalance = await runTransaction(db, async (txn) => {
    const ref = doc(db, 'customers', customerId);
    const snap = await txn.get(ref);

    if (!snap.exists()) throw new Error(`客戶不存在：${customerId}`);

    const current = snap.data().storeCredit || 0;
    const updated = current + amountCents;

    if (updated < 0) {
      throw new Error(`儲值金不足：目前 ${current}，欲扣除 ${Math.abs(amountCents)}。`);
    }

    txn.update(ref, {
      storeCredit: updated,
      updatedAt: Timestamp.now(),
    });

    // 稽核日誌
    txn.set(doc(collection(db, 'auditLog')), {
      action: 'CREDIT_ADJUSTED',
      targetId: customerId,
      uid: staffId,
      details: {
        previousBalance: current,
        adjustment: amountCents,
        newBalance: updated,
        reason: reason.trim(),
      },
      timestamp: Timestamp.now(),
    });

    return updated;
  });

  return newBalance;
}

/**
 * 取得客戶儲值金餘額
 * @param {string} customerId
 * @returns {Promise<number>} 餘額（分）
 */
export async function getStoreCredit(customerId) {
  requireAuth();
  if (!customerId) throw new Error('缺少客戶 ID。');

  const snap = await getDoc(doc(db, 'customers', customerId));
  if (!snap.exists()) throw new Error(`客戶不存在：${customerId}`);

  return snap.data().storeCredit || 0;
}
