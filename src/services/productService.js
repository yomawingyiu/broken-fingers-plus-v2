/**
 * 商品服務 (Product Service)
 *
 * 提供商品、分類、市集、員工、付款方式、折扣規則等的 CRUD 操作。
 * 遵循 transactionService.js 的設計範式：
 * - 所有操作前呼叫 requireAuth()
 * - 金額以整數（分）儲存
 * - 寫入操作同步寫入 auditLog
 * - 使用 Firestore batch/transaction 確保原子性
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
  startAfter,
  Timestamp,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../config/firebase.js';
import { requireAuth, getUserRole } from './authService.js';

// ==================================================================
// 商品 (Products)
// ==================================================================

/**
 * 取得所有商品（不含已刪除）
 * @param {object} [filters]
 * @param {string} [filters.category] - 分類篩選
 * @param {string} [filters.marketId] - 市集篩選
 * @param {number} [filters.maxResults=500] - 最大回傳筆數
 * @returns {Promise<Array<object>>}
 */
export async function getProducts(filters = {}) {
  requireAuth();

  const constraints = [where('deleted', '!=', true)];

  if (filters.category) {
    constraints.push(where('category', '==', filters.category));
  }
  if (filters.marketId) {
    constraints.push(where('marketId', '==', filters.marketId));
  }

  constraints.push(orderBy('name', 'asc'));
  constraints.push(limit(filters.maxResults || 500));

  const q = query(collection(db, 'products'), ...constraints);
  const snapshot = await getDocs(q);

  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * 以 ID 取得單筆商品
 * @param {string} productId
 * @returns {Promise<object|null>}
 */
export async function getProductById(productId) {
  requireAuth();
  if (!productId) throw new Error('缺少商品 ID。');

  const snap = await getDoc(doc(db, 'products', productId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/**
 * 新增商品
 * @param {object} product - { name, category, priceCents, stock, marketId, ... }
 * @param {string} staffId - 操作人員
 * @returns {Promise<object>} 新增的商品紀錄
 */
export async function createProduct(product, staffId) {
  requireAuth();
  if (!product.name?.trim()) throw new Error('商品名稱為必填。');
  if (!Number.isInteger(product.priceCents) || product.priceCents < 0) {
    throw new Error('價格必須為非負整數（分）。');
  }

  const id = product.id || doc(collection(db, 'products')).id;
  const now = Timestamp.now();

  const data = {
    ...product,
    id,
    name: product.name.trim(),
    stock: Number.isInteger(product.stock) ? product.stock : 0,
    deleted: false,
    createdAt: now,
    updatedAt: now,
    createdBy: staffId,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'products', id), data);

  // 稽核日誌
  batch.set(doc(collection(db, 'auditLog')), {
    action: 'PRODUCT_CREATED',
    targetId: id,
    uid: staffId,
    details: { name: data.name, priceCents: data.priceCents },
    timestamp: now,
  });

  await batch.commit();
  return data;
}

/**
 * 更新商品
 * @param {object} product - 須包含 id
 * @param {string} staffId
 * @returns {Promise<void>}
 */
export async function updateProduct(product, staffId) {
  requireAuth();
  if (!product.id) throw new Error('缺少商品 ID。');

  const ref = doc(db, 'products', product.id);
  const now = Timestamp.now();

  const updates = { ...product, updatedAt: now, updatedBy: staffId };
  delete updates.id; // 不覆蓋 document ID

  const batch = writeBatch(db);
  batch.update(ref, updates);

  batch.set(doc(collection(db, 'auditLog')), {
    action: 'PRODUCT_UPDATED',
    targetId: product.id,
    uid: staffId,
    details: updates,
    timestamp: now,
  });

  await batch.commit();
}

/**
 * 軟刪除商品
 * @param {string} productId
 * @param {string} staffId
 * @returns {Promise<void>}
 */
export async function deleteProduct(productId, staffId) {
  requireAuth();
  const role = await getUserRole();
  if (role !== 'admin' && role !== 'manager') {
    throw new Error('權限不足：僅經理或管理員可刪除商品。');
  }

  const now = Timestamp.now();
  const batch = writeBatch(db);

  batch.update(doc(db, 'products', productId), {
    deleted: true,
    deletedAt: now,
    deletedBy: staffId,
  });

  batch.set(doc(collection(db, 'auditLog')), {
    action: 'PRODUCT_DELETED',
    targetId: productId,
    uid: staffId,
    timestamp: now,
  });

  await batch.commit();
}

// ==================================================================
// 庫存操作
// ==================================================================

/**
 * 檢查庫存可用性
 * @param {Array<{productId: string, quantity: number}>} items
 * @returns {Promise<{available: boolean, shortages: Array}>}
 */
export async function checkStockAvailability(items) {
  requireAuth();

  const shortages = [];
  for (const item of items) {
    const snap = await getDoc(doc(db, 'products', item.productId));
    if (!snap.exists()) {
      shortages.push({ productId: item.productId, reason: '商品不存在' });
      continue;
    }
    const stock = snap.data().stock || 0;
    if (stock < item.quantity) {
      shortages.push({
        productId: item.productId,
        name: snap.data().name,
        available: stock,
        requested: item.quantity,
      });
    }
  }

  return { available: shortages.length === 0, shortages };
}

/**
 * 補貨
 * @param {string} productId
 * @param {number} amount - 補貨數量（正整數）
 * @param {{staffId: string, reason?: string}} meta
 * @returns {Promise<number>} 更新後庫存量
 */
export async function restockProduct(productId, amount, meta = {}) {
  requireAuth();

  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error('補貨數量必須為正整數。');
  }

  const newStock = await runTransaction(db, async (txn) => {
    const ref = doc(db, 'products', productId);
    const snap = await txn.get(ref);
    if (!snap.exists()) throw new Error(`商品不存在：${productId}`);

    const updated = (snap.data().stock || 0) + amount;
    txn.update(ref, { stock: updated, updatedAt: Timestamp.now() });

    txn.set(doc(collection(db, 'auditLog')), {
      action: 'PRODUCT_UPDATED',
      targetId: productId,
      uid: meta.staffId || 'unknown',
      details: { type: 'restock', amount, newStock: updated, reason: meta.reason },
      timestamp: Timestamp.now(),
    });

    return updated;
  });

  return newStock;
}

// ==================================================================
// 分類 (Categories)
// ==================================================================

/**
 * 取得所有分類
 * @returns {Promise<Array<object>>}
 */
export async function getCategories() {
  requireAuth();
  const snapshot = await getDocs(
    query(collection(db, 'categories'), orderBy('name', 'asc'))
  );
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// ==================================================================
// 市集 (Markets)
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

// ==================================================================
// 員工 (Staff)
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

// ==================================================================
// 付款方式 (Payment Methods)
// ==================================================================

/**
 * 取得付款方式列表
 * @returns {Promise<Array<object>>}
 */
export async function getPaymentMethods() {
  requireAuth();
  const snapshot = await getDocs(collection(db, 'paymentMethods'));
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// ==================================================================
// 折扣規則 (Discount Rules)
// ==================================================================

/**
 * 取得所有折扣規則
 * @returns {Promise<Array<object>>}
 */
export async function getDiscountRules() {
  requireAuth();
  const snapshot = await getDocs(collection(db, 'discountRules'));
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// ==================================================================
// 公告 (Bulletin)
// ==================================================================

/**
 * 取得當前公告
 * @returns {Promise<object|null>}
 */
export async function getBulletin() {
  requireAuth();
  const snap = await getDoc(doc(db, 'config', 'bulletin'));
  return snap.exists() ? snap.data() : null;
}

// ==================================================================
// 客戶列表（供 Transactions 頁面用，避免直接 import customerService 的循環）
// ==================================================================

/**
 * 取得所有客戶（簡略版，供下拉選單用）
 * @returns {Promise<Array<{id: string, name: string}>>}
 */
export async function getCustomers() {
  requireAuth();
  const snapshot = await getDocs(
    query(collection(db, 'customers'), orderBy('name', 'asc'))
  );
  return snapshot.docs.map((d) => ({ id: d.id, name: d.data().name, ...d.data() }));
}
