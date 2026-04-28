/**
 * 交易服務 (Transaction Service)
 *
 * 修正項目：
 *  - 庫存未於銷售時扣減 → 使用 batch write 原子操作
 *  - 儲值金雙重花費競爭條件 → 使用 Firestore transaction
 *  - 無防止重複提交保護 → 使用鎖定旗標 + 交易 ID 碰撞檢查
 *  - 無作廢/退貨功能 → 新增 voidTransaction / refundTransaction
 *  - 交易編號碰撞 → 使用 Firestore transaction 於計數器文件
 *
 * 金額單位：所有金額以「分」(cents) 為整數儲存，避免浮點誤差。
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
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../config/firebase.js';
import { requireAuth, getUserRole, getSessionInfo } from './authService.js';

// ------------------------------------------------------------------
// 防止重複提交的鎖定
// ------------------------------------------------------------------
let _checkoutInProgress = false;

// ==================================================================
// 交易編號產生
// ==================================================================

/**
 * 產生唯一交易編號
 * 格式：YYMMDD-XXXX（例如 260406-0001）
 * 使用 Firestore transaction 對 counters/{dateKey} 做原子遞增，
 * 確保不會發生編號碰撞。
 *
 * @returns {Promise<string>} 唯一交易編號
 */
export async function generateTransactionId() {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const dateKey = `${yy}${mm}${dd}`;

  const counterRef = doc(db, 'counters', `txn-${dateKey}`);

  const newCount = await runTransaction(db, async (transaction) => {
    const counterDoc = await transaction.get(counterRef);
    let count = 1;
    if (counterDoc.exists()) {
      count = counterDoc.data().count + 1;
    }
    transaction.set(counterRef, { count, updatedAt: serverTimestamp() });
    return count;
  });

  const seq = String(newCount).padStart(4, '0');
  return `${dateKey}-${seq}`;
}

// ==================================================================
// 結帳處理
// ==================================================================

/**
 * 處理結帳 — 原子操作：儲存交易 + 扣減庫存 + 扣除儲值金
 *
 * @param {Array<{productId: string, name: string, price: number, quantity: number}>} cart
 *   購物車項目。price 為整數（分）。
 * @param {{id: string, name: string} | null} customer - 客戶資訊（可為 null 表示散客）
 * @param {'cash' | 'credit' | 'storeCredit' | 'mixed'} paymentMethod - 付款方式
 * @param {string} staffId - 經辦人員 ID
 * @param {string} marketId - 所屬市場/分店 ID
 * @param {{storeCreditAmount?: number}} [paymentDetails] - 混合付款時的儲值金金額等
 * @returns {Promise<object>} 完成的交易紀錄
 * @throws {Error} 庫存不足、儲值金不足、或其他驗證錯誤
 */
export async function processCheckout(
  cart,
  customer,
  paymentMethod,
  staffId,
  marketId,
  paymentDetails = {}
) {
  // 防止重複提交
  if (_checkoutInProgress) {
    throw new Error('結帳處理中，請勿重複提交。');
  }
  _checkoutInProgress = true;

  try {
    requireAuth();

    // --- 驗證輸入 ---
    if (!cart || cart.length === 0) {
      throw new Error('購物車不可為空。');
    }
    if (!staffId) throw new Error('缺少經辦人員 ID。');
    if (!marketId) throw new Error('缺少市場 ID。');

    for (const item of cart) {
      if (!item.productId || !item.quantity || item.quantity <= 0) {
        throw new Error(`購物車項目無效：${JSON.stringify(item)}`);
      }
      if (!Number.isInteger(item.price) || item.price < 0) {
        throw new Error(`商品價格必須為非負整數（分）：${item.productId}`);
      }
    }

    // --- 計算總金額 ---
    const totalAmount = cart.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0
    );

    // --- 產生交易編號 ---
    const transactionId = await generateTransactionId();

    // --- 使用 Firestore transaction 確保原子性 ---
    const transactionData = await runTransaction(db, async (firestoreTxn) => {
      // 1. 讀取所有相關商品文件，檢查庫存
      const productRefs = cart.map((item) =>
        doc(db, 'products', item.productId)
      );
      const productSnaps = await Promise.all(
        productRefs.map((ref) => firestoreTxn.get(ref))
      );

      for (let i = 0; i < cart.length; i++) {
        const snap = productSnaps[i];
        if (!snap.exists()) {
          throw new Error(`商品不存在：${cart[i].productId}`);
        }
        const currentStock = snap.data().stock;
        if (currentStock < cart[i].quantity) {
          throw new Error(
            `庫存不足：「${cart[i].name || cart[i].productId}」` +
            `（現有 ${currentStock}，需要 ${cart[i].quantity}）`
          );
        }
      }

      // 2. 若使用儲值金，檢查餘額
      let storeCreditUsed = 0;
      let customerRef = null;
      let customerSnap = null;

      if (
        paymentMethod === 'storeCredit' ||
        paymentMethod === 'mixed'
      ) {
        if (!customer || !customer.id) {
          throw new Error('使用儲值金付款時必須指定客戶。');
        }
        customerRef = doc(db, 'customers', customer.id);
        customerSnap = await firestoreTxn.get(customerRef);

        if (!customerSnap.exists()) {
          throw new Error(`客戶不存在：${customer.id}`);
        }

        storeCreditUsed =
          paymentMethod === 'storeCredit'
            ? totalAmount
            : (paymentDetails.storeCreditAmount || 0);

        if (!Number.isInteger(storeCreditUsed) || storeCreditUsed < 0) {
          throw new Error('儲值金金額必須為非負整數。');
        }

        const currentCredit = customerSnap.data().storeCredit || 0;
        if (currentCredit < storeCreditUsed) {
          throw new Error(
            `儲值金不足：餘額 ${currentCredit}，需要 ${storeCreditUsed}。`
          );
        }
      }

      // 3. 執行寫入 — 扣減庫存
      for (let i = 0; i < cart.length; i++) {
        const currentStock = productSnaps[i].data().stock;
        firestoreTxn.update(productRefs[i], {
          stock: currentStock - cart[i].quantity,
        });
      }

      // 4. 扣除儲值金
      if (storeCreditUsed > 0 && customerRef && customerSnap) {
        const currentCredit = customerSnap.data().storeCredit || 0;
        firestoreTxn.update(customerRef, {
          storeCredit: currentCredit - storeCreditUsed,
        });
      }

      // 5. 儲存交易紀錄
      const now = Timestamp.now();
      const txnData = {
        transactionId,
        items: cart.map((item) => ({
          productId: item.productId,
          name: item.name,
          price: item.price,
          quantity: item.quantity,
          subtotal: item.price * item.quantity,
        })),
        totalAmount,
        paymentMethod,
        storeCreditUsed,
        customerId: customer ? customer.id : null,
        customerName: customer ? customer.name : null,
        staffId,
        marketId,
        status: 'completed',
        timestamp: now,
        createdAt: now,
      };

      const txnRef = doc(db, 'transactions', transactionId);
      firestoreTxn.set(txnRef, txnData);

      // 6. 寫入稽核日誌
      const auditRef = doc(collection(db, 'auditLog'));
      firestoreTxn.set(auditRef, {
        action: 'TRANSACTION_CREATE',
        targetId: transactionId,
        uid: staffId,
        details: { totalAmount, paymentMethod, itemCount: cart.length },
        timestamp: now,
      });

      return txnData;
    });

    return transactionData;
  } finally {
    _checkoutInProgress = false;
  }
}

// ==================================================================
// 作廢交易
// ==================================================================

/**
 * 作廢交易（軟刪除）— 標記為已作廢、還原庫存、退回儲值金
 *
 * @param {string} transactionId - 欲作廢的交易編號
 * @param {string} reason - 作廢原因
 * @param {string} staffId - 操作人員 ID
 * @returns {Promise<void>}
 */
export async function voidTransaction(transactionId, reason, staffId) {
  requireAuth();

  if (!transactionId) throw new Error('缺少交易編號。');
  if (!reason) throw new Error('作廢原因為必填。');

  await runTransaction(db, async (firestoreTxn) => {
    const txnRef = doc(db, 'transactions', transactionId);
    const txnSnap = await firestoreTxn.get(txnRef);

    if (!txnSnap.exists()) {
      throw new Error(`交易不存在：${transactionId}`);
    }

    const txnData = txnSnap.data();

    if (txnData.status === 'voided') {
      throw new Error('此交易已被作廢。');
    }

    // 還原庫存
    for (const item of txnData.items) {
      const productRef = doc(db, 'products', item.productId);
      const productSnap = await firestoreTxn.get(productRef);
      if (productSnap.exists()) {
        firestoreTxn.update(productRef, {
          stock: productSnap.data().stock + item.quantity,
        });
      }
    }

    // 退回儲值金
    if (txnData.storeCreditUsed > 0 && txnData.customerId) {
      const customerRef = doc(db, 'customers', txnData.customerId);
      const customerSnap = await firestoreTxn.get(customerRef);
      if (customerSnap.exists()) {
        firestoreTxn.update(customerRef, {
          storeCredit:
            (customerSnap.data().storeCredit || 0) + txnData.storeCreditUsed,
        });
      }
    }

    // 標記為已作廢
    firestoreTxn.update(txnRef, {
      status: 'voided',
      voidedAt: Timestamp.now(),
      voidedBy: staffId,
      voidReason: reason,
    });

    // 寫入稽核日誌
    const auditRef = doc(collection(db, 'auditLog'));
    firestoreTxn.set(auditRef, {
      action: 'TRANSACTION_VOID',
      targetId: transactionId,
      uid: staffId,
      details: { reason, originalAmount: txnData.totalAmount },
      timestamp: Timestamp.now(),
    });
  });
}

// ==================================================================
// 退貨 / 退款
// ==================================================================

/**
 * 退貨／退款 — 支援部分或全額退款
 * 建立退款交易、還原退回商品庫存、發放儲值金。
 *
 * @param {string} transactionId - 原始交易編號
 * @param {Array<{productId: string, quantity: number}>} items - 欲退回的商品與數量
 * @param {string} reason - 退款原因
 * @param {string} staffId - 操作人員 ID
 * @returns {Promise<object>} 退款交易紀錄
 */
export async function refundTransaction(transactionId, items, reason, staffId) {
  requireAuth();

  if (!transactionId) throw new Error('缺少原始交易編號。');
  if (!items || items.length === 0) throw new Error('退回商品清單不可為空。');
  if (!reason) throw new Error('退款原因為必填。');

  const refundTxnId = await generateTransactionId();

  const refundData = await runTransaction(db, async (firestoreTxn) => {
    // 讀取原始交易
    const txnRef = doc(db, 'transactions', transactionId);
    const txnSnap = await firestoreTxn.get(txnRef);

    if (!txnSnap.exists()) {
      throw new Error(`交易不存在：${transactionId}`);
    }

    const txnData = txnSnap.data();

    if (txnData.status === 'voided') {
      throw new Error('已作廢的交易無法退款。');
    }

    // 比對退回數量
    let refundAmount = 0;
    const refundItems = [];

    for (const refundItem of items) {
      const originalItem = txnData.items.find(
        (i) => i.productId === refundItem.productId
      );
      if (!originalItem) {
        throw new Error(`原始交易中無此商品：${refundItem.productId}`);
      }
      if (refundItem.quantity > originalItem.quantity) {
        throw new Error(
          `退回數量超過原始購買數量：${refundItem.productId}` +
          `（原購 ${originalItem.quantity}，退回 ${refundItem.quantity}）`
        );
      }

      const subtotal = originalItem.price * refundItem.quantity;
      refundAmount += subtotal;

      refundItems.push({
        productId: refundItem.productId,
        name: originalItem.name,
        price: originalItem.price,
        quantity: refundItem.quantity,
        subtotal,
      });
    }

    // 還原庫存
    for (const item of refundItems) {
      const productRef = doc(db, 'products', item.productId);
      const productSnap = await firestoreTxn.get(productRef);
      if (productSnap.exists()) {
        firestoreTxn.update(productRef, {
          stock: productSnap.data().stock + item.quantity,
        });
      }
    }

    // 若有客戶，發放儲值金作為退款
    if (txnData.customerId) {
      const customerRef = doc(db, 'customers', txnData.customerId);
      const customerSnap = await firestoreTxn.get(customerRef);
      if (customerSnap.exists()) {
        firestoreTxn.update(customerRef, {
          storeCredit:
            (customerSnap.data().storeCredit || 0) + refundAmount,
        });
      }
    }

    // 建立退款交易紀錄
    const now = Timestamp.now();
    const refundTxnData = {
      transactionId: refundTxnId,
      type: 'refund',
      originalTransactionId: transactionId,
      items: refundItems,
      totalAmount: refundAmount,
      customerId: txnData.customerId || null,
      customerName: txnData.customerName || null,
      staffId,
      marketId: txnData.marketId,
      status: 'completed',
      reason,
      timestamp: now,
      createdAt: now,
    };

    const refundRef = doc(db, 'transactions', refundTxnId);
    firestoreTxn.set(refundRef, refundTxnData);

    // 更新原始交易狀態
    const isFullRefund = items.length === txnData.items.length &&
      items.every((ri) => {
        const orig = txnData.items.find((oi) => oi.productId === ri.productId);
        return orig && ri.quantity === orig.quantity;
      });

    firestoreTxn.update(txnRef, {
      status: isFullRefund ? 'refunded' : 'partially_refunded',
      refundTransactionId: refundTxnId,
      refundedAt: now,
    });

    // 稽核日誌
    const auditRef = doc(collection(db, 'auditLog'));
    firestoreTxn.set(auditRef, {
      action: 'TRANSACTION_REFUND',
      targetId: transactionId,
      uid: staffId,
      details: {
        refundTransactionId: refundTxnId,
        refundAmount,
        reason,
        isFullRefund,
      },
      timestamp: now,
    });

    return refundTxnData;
  });

  return refundData;
}

// ==================================================================
// 編輯交易
// ==================================================================

/**
 * 編輯交易 — 驗證角色、儲存修改前後至稽核日誌
 *
 * @param {string} transactionId - 交易編號
 * @param {object} updates - 欲更新的欄位
 * @param {string} staffId - 操作人員 ID
 * @returns {Promise<void>}
 */
export async function editTransaction(transactionId, updates, staffId) {
  requireAuth();
  const role = await getUserRole();

  if (role !== 'admin' && role !== 'manager') {
    throw new Error('權限不足：僅經理或管理員可編輯交易。');
  }

  if (!transactionId) throw new Error('缺少交易編號。');

  const txnRef = doc(db, 'transactions', transactionId);

  await runTransaction(db, async (firestoreTxn) => {
    const txnSnap = await firestoreTxn.get(txnRef);
    if (!txnSnap.exists()) {
      throw new Error(`交易不存在：${transactionId}`);
    }

    const beforeData = txnSnap.data();

    // 禁止修改關鍵欄位
    const immutableFields = ['transactionId', 'createdAt', 'timestamp'];
    for (const field of immutableFields) {
      if (field in updates) {
        throw new Error(`不可修改欄位：${field}`);
      }
    }

    firestoreTxn.update(txnRef, {
      ...updates,
      updatedAt: Timestamp.now(),
      updatedBy: staffId,
    });

    // 稽核日誌 — 記錄修改前後
    const auditRef = doc(collection(db, 'auditLog'));
    firestoreTxn.set(auditRef, {
      action: 'TRANSACTION_EDIT',
      targetId: transactionId,
      uid: staffId,
      details: {
        before: beforeData,
        after: updates,
      },
      timestamp: Timestamp.now(),
    });
  });
}

// ==================================================================
// 刪除交易（硬刪除）
// ==================================================================

/**
 * 硬刪除交易 — 僅限經理或管理員
 *
 * @param {string} transactionId - 交易編號
 * @param {string} staffId - 操作人員 ID
 * @returns {Promise<void>}
 */
export async function deleteTransaction(transactionId, staffId) {
  requireAuth();
  const role = await getUserRole();

  if (role !== 'admin' && role !== 'manager') {
    throw new Error('權限不足：僅經理或管理員可刪除交易。');
  }

  if (!transactionId) throw new Error('缺少交易編號。');

  const txnRef = doc(db, 'transactions', transactionId);
  const txnSnap = await getDoc(txnRef);

  if (!txnSnap.exists()) {
    throw new Error(`交易不存在：${transactionId}`);
  }

  const txnData = txnSnap.data();

  // 先寫入稽核日誌再刪除
  const batch = writeBatch(db);

  const auditRef = doc(collection(db, 'auditLog'));
  batch.set(auditRef, {
    action: 'TRANSACTION_DELETE',
    targetId: transactionId,
    uid: staffId,
    details: { deletedData: txnData },
    timestamp: Timestamp.now(),
  });

  batch.delete(txnRef);

  await batch.commit();
}

// ==================================================================
// 查詢交易
// ==================================================================

/**
 * 查詢交易紀錄 — 使用 Firestore 查詢層級過濾（非客戶端過濾）
 *
 * @param {object} filters - 篩選條件
 * @param {string} [filters.marketId] - 市場 ID
 * @param {string} [filters.staffId] - 人員 ID
 * @param {string} [filters.paymentMethod] - 付款方式
 * @param {Date} [filters.startDate] - 起始日期
 * @param {Date} [filters.endDate] - 結束日期
 * @param {number} [filters.maxResults=100] - 最大回傳筆數
 * @returns {Promise<Array<object>>} 交易紀錄陣列
 */
export async function getTransactions(filters = {}) {
  requireAuth();

  const constraints = [];

  if (filters.marketId) {
    constraints.push(where('marketId', '==', filters.marketId));
  }
  if (filters.staffId) {
    constraints.push(where('staffId', '==', filters.staffId));
  }
  if (filters.paymentMethod) {
    constraints.push(where('paymentMethod', '==', filters.paymentMethod));
  }
  if (filters.startDate) {
    constraints.push(
      where('timestamp', '>=', Timestamp.fromDate(filters.startDate))
    );
  }
  if (filters.endDate) {
    constraints.push(
      where('timestamp', '<=', Timestamp.fromDate(filters.endDate))
    );
  }

  constraints.push(orderBy('timestamp', 'desc'));
  constraints.push(limit(filters.maxResults || 100));

  const q = query(collection(db, 'transactions'), ...constraints);
  const snapshot = await getDocs(q);

  return snapshot.docs.map((docSnap) => ({
    id: docSnap.id,
    ...docSnap.data(),
  }));
}

/**
 * 以交易編號取得單筆交易
 *
 * @param {string} transactionId - 交易編號
 * @returns {Promise<object | null>} 交易紀錄，或 null（不存在時）
 */
export async function getTransactionById(transactionId) {
  requireAuth();

  if (!transactionId) throw new Error('缺少交易編號。');

  const txnRef = doc(db, 'transactions', transactionId);
  const txnSnap = await getDoc(txnRef);

  if (!txnSnap.exists()) return null;

  return { id: txnSnap.id, ...txnSnap.data() };
}
