/**
 * BROKEN FINGERS PLUS v2 - 庫存管理元件
 *
 * 修正項目：
 *  - 存取控制：依角色限制編輯 / 刪除
 *  - 負數價格 / 庫存防護：所有數值欄位 >= 0
 *  - 重複 SKU 檢查：使用 Firestore query（非客戶端陣列）
 *  - 分類刪除串聯：刪除分類時將該分類商品更新為「未分類」
 *  - 稽核軌跡：紀錄所有商品變更前後值
 *  - 必填欄位驗證：名稱、SKU、價格非空 / 非負
 *  - 分頁：游標式分頁，每頁 50 筆
 *  - 確認對話框：使用 ConfirmDialog（取代 window.confirm）
 *
 * @module Inventory
 */

import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  Timestamp,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../config/firebase.js';
import { getUserRole, requireAuth } from '../../services/authService.js';
import { toCents, toDollars, formatCurrency } from '../../utils/currency.js';
import {
  sanitizeInput,
  validateProduct,
  generateSecureId,
} from '../../utils/validation.js';
import ConfirmDialog from '../common/ConfirmDialog.jsx';
import { useToast } from '../common/Toast.jsx';

// ------------------------------------------------------------------
// 常數
// ------------------------------------------------------------------
const PAGE_SIZE = 50;
const LOW_STOCK_THRESHOLD = 5;

// ------------------------------------------------------------------
// 主元件
// ------------------------------------------------------------------

export default function Inventory() {
  const toast = useToast();

  // --- 權限 ---
  const [userRole, setUserRole] = useState('cashier');

  // --- 商品列表 ---
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [lastDoc, setLastDoc] = useState(null);
  const [hasMore, setHasMore] = useState(true);

  // --- 分類 ---
  const [categories, setCategories] = useState([]);
  const [categoryFormOpen, setCategoryFormOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const [categoryName, setCategoryName] = useState('');

  // --- 搜尋 / 篩選 ---
  const [searchTerm, setSearchTerm] = useState('');
  const [filterCategory, setFilterCategory] = useState('');

  // --- 商品表單 ---
  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [formData, setFormData] = useState(getEmptyForm());

  // --- 補貨 Modal ---
  const [restockTarget, setRestockTarget] = useState(null);
  const [restockQty, setRestockQty] = useState('');

  // --- 確認對話框 ---
  const [confirmDialog, setConfirmDialog] = useState({
    isOpen: false,
    title: '',
    message: '',
    variant: 'danger',
    onConfirm: () => {},
  });

  const canEdit = userRole === 'admin' || userRole === 'manager';

  // ------------------------------------------------------------------
  // 初始化
  // ------------------------------------------------------------------

  useEffect(() => {
    (async () => {
      try {
        requireAuth();
        const role = await getUserRole();
        setUserRole(role);
      } catch {
        toast.error('無法取得使用者角色 (Failed to get user role)');
      }
    })();
  }, [toast]);

  // 載入分類
  useEffect(() => {
    loadCategories();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 載入商品（首頁）
  useEffect(() => {
    loadProducts(true);
  }, [filterCategory]); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------------
  // 資料載入
  // ------------------------------------------------------------------

  async function loadCategories() {
    try {
      const snap = await getDocs(collection(db, 'categories'));
      setCategories(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    } catch (err) {
      toast.error(`載入分類失敗：${err.message}`);
    }
  }

  /**
   * 載入商品 — 游標式分頁
   * @param {boolean} reset - 是否重置至第一頁
   */
  async function loadProducts(reset = false) {
    setLoading(true);
    try {
      const constraints = [orderBy('name'), limit(PAGE_SIZE)];

      if (filterCategory) {
        constraints.unshift(where('category', '==', filterCategory));
      }

      if (!reset && lastDoc) {
        constraints.push(startAfter(lastDoc));
      }

      const q = query(collection(db, 'products'), ...constraints);
      const snap = await getDocs(q);

      const newProducts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

      if (reset) {
        setProducts(newProducts);
      } else {
        setProducts((prev) => [...prev, ...newProducts]);
      }

      setLastDoc(snap.docs[snap.docs.length - 1] || null);
      setHasMore(snap.docs.length === PAGE_SIZE);
    } catch (err) {
      toast.error(`載入商品失敗：${err.message}`);
    } finally {
      setLoading(false);
    }
  }

  // ------------------------------------------------------------------
  // 搜尋過濾（客戶端，針對已載入資料）
  // ------------------------------------------------------------------

  const filteredProducts = useMemo(() => {
    if (!searchTerm.trim()) return products;
    const term = searchTerm.toLowerCase().trim();
    return products.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(term) ||
        (p.sku || '').toLowerCase().includes(term)
    );
  }, [products, searchTerm]);

  // ------------------------------------------------------------------
  // SKU 重複檢查（Firestore query）
  // ------------------------------------------------------------------

  /**
   * 檢查 SKU 是否已被其他商品使用
   * @param {string} sku
   * @param {string|null} excludeId - 排除的商品 ID（編輯時）
   * @returns {Promise<boolean>} 是否重複
   */
  async function isSkuDuplicate(sku, excludeId = null) {
    const q = query(
      collection(db, 'products'),
      where('sku', '==', sku.trim()),
      limit(2)
    );
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      if (d.id !== excludeId) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------
  // 商品表單
  // ------------------------------------------------------------------

  function getEmptyForm() {
    return {
      sku: '',
      name: '',
      category: '',
      style: '',
      color: '',
      price: '',
      stock: '0',
      setOptions: '',
    };
  }

  function openAddForm() {
    if (!canEdit) {
      toast.warning('權限不足：僅經理或管理員可新增商品 (Insufficient permissions)');
      return;
    }
    setEditingProduct(null);
    setFormData(getEmptyForm());
    setFormOpen(true);
  }

  function openEditForm(product) {
    if (!canEdit) {
      toast.warning('權限不足：僅經理或管理員可編輯商品 (Insufficient permissions)');
      return;
    }
    setEditingProduct(product);
    setFormData({
      sku: product.sku || '',
      name: product.name || '',
      category: product.category || '',
      style: product.style || '',
      color: product.color || '',
      price: product.priceCents != null ? String(toDollars(product.priceCents)) : String(product.price || ''),
      stock: String(product.stock ?? 0),
      setOptions: product.setOptions || '',
    });
    setFormOpen(true);
  }

  function handleFormChange(field, value) {
    setFormData((prev) => ({ ...prev, [field]: value }));
  }

  /**
   * 驗證並儲存商品
   */
  async function handleSaveProduct() {
    if (!canEdit) {
      toast.warning('權限不足 (Insufficient permissions)');
      return;
    }

    // 清理輸入
    const sku = sanitizeInput(formData.sku, 50).trim();
    const name = sanitizeInput(formData.name, 200).trim();
    const priceVal = parseFloat(formData.price);
    const stockVal = parseInt(formData.stock, 10);

    // --- 必填驗證 ---
    const errors = [];
    if (!sku) errors.push('SKU 不可為空');
    if (!name) errors.push('商品名稱不可為空');
    if (isNaN(priceVal) || priceVal < 0) errors.push('價格必須為非負數');
    if (isNaN(stockVal) || stockVal < 0) errors.push('庫存必須為非負數');

    if (errors.length > 0) {
      toast.error(errors.join('；'));
      return;
    }

    // --- SKU 重複檢查（Firestore query） ---
    try {
      const dup = await isSkuDuplicate(sku, editingProduct?.id || null);
      if (dup) {
        toast.error(`SKU「${sku}」已被其他商品使用 (Duplicate SKU)`);
        return;
      }
    } catch (err) {
      toast.error(`SKU 檢查失敗：${err.message}`);
      return;
    }

    const priceCents = toCents(priceVal);

    const productData = {
      sku,
      name,
      category: sanitizeInput(formData.category, 100),
      style: sanitizeInput(formData.style, 100),
      color: sanitizeInput(formData.color, 50),
      priceCents,
      stock: stockVal,
      setOptions: sanitizeInput(formData.setOptions, 500),
      updatedAt: serverTimestamp(),
    };

    // 額外驗證
    const validation = validateProduct({ ...productData, price: priceVal });
    if (!validation.valid) {
      toast.error(validation.errors.join('；'));
      return;
    }

    try {
      if (editingProduct) {
        // --- 編輯 ---
        const ref = doc(db, 'products', editingProduct.id);
        await updateDoc(ref, productData);

        // 稽核日誌
        await addDoc(collection(db, 'auditLog'), {
          action: 'PRODUCT_UPDATE',
          targetId: editingProduct.id,
          uid: requireAuth().uid,
          details: {
            before: {
              sku: editingProduct.sku,
              name: editingProduct.name,
              priceCents: editingProduct.priceCents,
              stock: editingProduct.stock,
              category: editingProduct.category,
            },
            after: {
              sku: productData.sku,
              name: productData.name,
              priceCents: productData.priceCents,
              stock: productData.stock,
              category: productData.category,
            },
          },
          timestamp: Timestamp.now(),
        });

        toast.success(`商品「${name}」已更新 (Product updated)`);
      } else {
        // --- 新增 ---
        const newId = generateSecureId();
        const ref = doc(db, 'products', newId);
        await setDoc(ref, { ...productData, createdAt: serverTimestamp() });

        await addDoc(collection(db, 'auditLog'), {
          action: 'PRODUCT_CREATE',
          targetId: newId,
          uid: requireAuth().uid,
          details: { after: productData },
          timestamp: Timestamp.now(),
        });

        toast.success(`商品「${name}」已新增 (Product added)`);
      }

      setFormOpen(false);
      loadProducts(true);
    } catch (err) {
      toast.error(`儲存失敗：${err.message}`);
    }
  }

  // ------------------------------------------------------------------
  // 刪除商品
  // ------------------------------------------------------------------

  function requestDeleteProduct(product) {
    if (!canEdit) {
      toast.warning('權限不足 (Insufficient permissions)');
      return;
    }
    setConfirmDialog({
      isOpen: true,
      title: '刪除商品 (Delete Product)',
      message: `確定要刪除「${product.name}」(SKU: ${product.sku}) 嗎？\n此操作無法復原。`,
      variant: 'danger',
      onConfirm: () => executeDeleteProduct(product),
    });
  }

  async function executeDeleteProduct(product) {
    setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
    try {
      await deleteDoc(doc(db, 'products', product.id));

      await addDoc(collection(db, 'auditLog'), {
        action: 'PRODUCT_DELETE',
        targetId: product.id,
        uid: requireAuth().uid,
        details: { before: { sku: product.sku, name: product.name, priceCents: product.priceCents } },
        timestamp: Timestamp.now(),
      });

      toast.success(`商品「${product.name}」已刪除 (Product deleted)`);
      loadProducts(true);
    } catch (err) {
      toast.error(`刪除失敗：${err.message}`);
    }
  }

  // ------------------------------------------------------------------
  // 補貨 (Restock) — 使用 Modal
  // ------------------------------------------------------------------

  function openRestockModal(product) {
    if (!canEdit) {
      toast.warning('權限不足 (Insufficient permissions)');
      return;
    }
    setRestockTarget(product);
    setRestockQty('');
  }

  async function handleRestock() {
    if (!restockTarget) return;

    const qty = parseInt(restockQty, 10);
    if (isNaN(qty) || qty <= 0) {
      toast.error('補貨數量必須為正整數 (Quantity must be positive)');
      return;
    }

    try {
      const ref = doc(db, 'products', restockTarget.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        toast.error('商品不存在 (Product not found)');
        setRestockTarget(null);
        return;
      }

      const currentStock = snap.data().stock || 0;
      const newStock = currentStock + qty;

      await updateDoc(ref, { stock: newStock, updatedAt: serverTimestamp() });

      await addDoc(collection(db, 'auditLog'), {
        action: 'PRODUCT_RESTOCK',
        targetId: restockTarget.id,
        uid: requireAuth().uid,
        details: { before: { stock: currentStock }, after: { stock: newStock }, added: qty },
        timestamp: Timestamp.now(),
      });

      toast.success(`「${restockTarget.name}」已補貨 +${qty} (Restocked)`);
      setRestockTarget(null);
      loadProducts(true);
    } catch (err) {
      toast.error(`補貨失敗：${err.message}`);
    }
  }

  // ------------------------------------------------------------------
  // 分類管理
  // ------------------------------------------------------------------

  function openAddCategory() {
    if (!canEdit) {
      toast.warning('權限不足 (Insufficient permissions)');
      return;
    }
    setEditingCategory(null);
    setCategoryName('');
    setCategoryFormOpen(true);
  }

  function openEditCategory(cat) {
    if (!canEdit) {
      toast.warning('權限不足 (Insufficient permissions)');
      return;
    }
    setEditingCategory(cat);
    setCategoryName(cat.name);
    setCategoryFormOpen(true);
  }

  async function handleSaveCategory() {
    const name = sanitizeInput(categoryName, 100).trim();
    if (!name) {
      toast.error('分類名稱不可為空 (Category name required)');
      return;
    }

    try {
      if (editingCategory) {
        await updateDoc(doc(db, 'categories', editingCategory.id), {
          name,
          updatedAt: serverTimestamp(),
        });
        toast.success(`分類「${name}」已更新`);
      } else {
        await addDoc(collection(db, 'categories'), {
          name,
          createdAt: serverTimestamp(),
        });
        toast.success(`分類「${name}」已新增`);
      }
      setCategoryFormOpen(false);
      loadCategories();
    } catch (err) {
      toast.error(`儲存分類失敗：${err.message}`);
    }
  }

  /**
   * 刪除分類 — 串聯更新：將使用該分類的商品改為「未分類」
   */
  function requestDeleteCategory(cat) {
    if (!canEdit) {
      toast.warning('權限不足 (Insufficient permissions)');
      return;
    }
    setConfirmDialog({
      isOpen: true,
      title: '刪除分類 (Delete Category)',
      message: `確定要刪除分類「${cat.name}」嗎？\n該分類下的所有商品將自動歸入「未分類」。`,
      variant: 'warning',
      onConfirm: () => executeDeleteCategory(cat),
    });
  }

  async function executeDeleteCategory(cat) {
    setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
    try {
      // 串聯更新：將使用此分類的商品改為「未分類」
      const productsQuery = query(
        collection(db, 'products'),
        where('category', '==', cat.name)
      );
      const snap = await getDocs(productsQuery);

      const batch = writeBatch(db);

      snap.docs.forEach((d) => {
        batch.update(d.ref, { category: '未分類', updatedAt: serverTimestamp() });
      });

      batch.delete(doc(db, 'categories', cat.id));
      await batch.commit();

      await addDoc(collection(db, 'auditLog'), {
        action: 'CATEGORY_DELETE',
        targetId: cat.id,
        uid: requireAuth().uid,
        details: {
          categoryName: cat.name,
          productsAffected: snap.docs.length,
        },
        timestamp: Timestamp.now(),
      });

      toast.success(
        `分類「${cat.name}」已刪除，${snap.docs.length} 個商品已改為「未分類」`
      );
      loadCategories();
      loadProducts(true);
    } catch (err) {
      toast.error(`刪除分類失敗：${err.message}`);
    }
  }

  // ------------------------------------------------------------------
  // 匯入 / 匯出
  // ------------------------------------------------------------------

  async function handleExport() {
    try {
      const snap = await getDocs(
        query(collection(db, 'products'), orderBy('name'))
      );
      const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `inventory-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('匯出成功 (Export successful)');
    } catch (err) {
      toast.error(`匯出失敗：${err.message}`);
    }
  }

  function handleImport(e) {
    if (!canEdit) {
      toast.warning('權限不足 (Insufficient permissions)');
      return;
    }

    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const items = JSON.parse(ev.target.result);
        if (!Array.isArray(items)) {
          toast.error('匯入檔案格式錯誤：必須為 JSON 陣列');
          return;
        }

        let successCount = 0;
        let errorCount = 0;

        for (const item of items) {
          const validation = validateProduct(item);
          if (!validation.valid) {
            errorCount++;
            continue;
          }

          const priceCents =
            item.priceCents != null
              ? Math.round(item.priceCents)
              : toCents(parseFloat(item.price) || 0);
          const stock = Math.max(0, parseInt(item.stock, 10) || 0);

          const data = {
            sku: sanitizeInput(item.sku || '', 50),
            name: sanitizeInput(item.name, 200),
            category: sanitizeInput(item.category || '未分類', 100),
            style: sanitizeInput(item.style || '', 100),
            color: sanitizeInput(item.color || '', 50),
            priceCents,
            stock,
            setOptions: sanitizeInput(item.setOptions || '', 500),
            updatedAt: serverTimestamp(),
          };

          try {
            if (item.id) {
              await setDoc(doc(db, 'products', item.id), data, { merge: true });
            } else {
              await addDoc(collection(db, 'products'), {
                ...data,
                createdAt: serverTimestamp(),
              });
            }
            successCount++;
          } catch {
            errorCount++;
          }
        }

        toast.success(
          `匯入完成：成功 ${successCount} 筆，失敗 ${errorCount} 筆`
        );
        loadProducts(true);
      } catch (err) {
        toast.error(`匯入失敗：${err.message}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  // ------------------------------------------------------------------
  // 渲染
  // ------------------------------------------------------------------

  return (
    <div className="max-w-7xl mx-auto px-4 py-6">
      {/* 頁面標題 */}
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-gray-800">
          庫存管理 (Inventory)
        </h1>
        <div className="flex gap-2">
          <button
            onClick={handleExport}
            className="px-3 py-2 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg transition"
          >
            匯出 (Export)
          </button>
          <label className="px-3 py-2 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg transition cursor-pointer">
            匯入 (Import)
            <input type="file" accept=".json" onChange={handleImport} className="hidden" />
          </label>
          {canEdit && (
            <button
              onClick={openAddForm}
              className="px-4 py-2 text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 rounded-lg transition"
            >
              + 新增商品 (Add Product)
            </button>
          )}
        </div>
      </div>

      {/* 搜尋 + 篩選列 */}
      <div className="flex flex-wrap gap-3 mb-4">
        <input
          type="text"
          placeholder="搜尋名稱 / SKU (Search)..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="flex-1 min-w-[200px] px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
        />
        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          className="px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
        >
          <option value="">全部分類 (All Categories)</option>
          {categories.map((c) => (
            <option key={c.id} value={c.name}>
              {c.name}
            </option>
          ))}
        </select>
        <button
          onClick={openAddCategory}
          className="px-3 py-2 text-sm bg-leather-500 hover:bg-leather-600 text-white rounded-lg transition"
        >
          管理分類 (Categories)
        </button>
      </div>

      {/* 分類管理面板 */}
      {categoryFormOpen && (
        <div className="mb-4 p-4 bg-gray-50 border rounded-lg">
          <h3 className="font-semibold mb-3">
            {editingCategory ? '編輯分類 (Edit Category)' : '新增分類 (Add Category)'}
          </h3>
          <div className="flex gap-2 mb-3">
            <input
              type="text"
              value={categoryName}
              onChange={(e) => setCategoryName(e.target.value)}
              placeholder="分類名稱 (Category name)"
              className="flex-1 px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
            />
            <button
              onClick={handleSaveCategory}
              className="px-4 py-2 text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 rounded-lg"
            >
              儲存 (Save)
            </button>
            <button
              onClick={() => setCategoryFormOpen(false)}
              className="px-4 py-2 text-sm text-gray-600 bg-gray-200 hover:bg-gray-300 rounded-lg"
            >
              取消 (Cancel)
            </button>
          </div>
          {/* 分類列表 */}
          <div className="flex flex-wrap gap-2">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center gap-1 px-3 py-1.5 bg-white border rounded-full text-sm"
              >
                <span>{cat.name}</span>
                {canEdit && (
                  <>
                    <button
                      onClick={() => openEditCategory(cat)}
                      className="text-brand-600 hover:text-brand-800 ml-1"
                      title="編輯"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                    </button>
                    <button
                      onClick={() => requestDeleteCategory(cat)}
                      className="text-red-500 hover:text-red-700"
                      title="刪除"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 商品列表 */}
      {loading && products.length === 0 ? (
        <div className="space-y-3">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="h-14 bg-gray-100 rounded-lg animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          <div className="overflow-x-auto border rounded-lg">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left">
                <tr>
                  <th className="px-3 py-3 font-medium text-gray-600">SKU</th>
                  <th className="px-3 py-3 font-medium text-gray-600">名稱 (Name)</th>
                  <th className="px-3 py-3 font-medium text-gray-600">分類 (Category)</th>
                  <th className="px-3 py-3 font-medium text-gray-600">款式 (Style)</th>
                  <th className="px-3 py-3 font-medium text-gray-600">顏色 (Color)</th>
                  <th className="px-3 py-3 font-medium text-gray-600 text-right">價格 (Price)</th>
                  <th className="px-3 py-3 font-medium text-gray-600 text-right">庫存 (Stock)</th>
                  <th className="px-3 py-3 font-medium text-gray-600 text-center">操作 (Actions)</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredProducts.map((product) => {
                  const isLowStock = (product.stock ?? 0) <= LOW_STOCK_THRESHOLD;
                  return (
                    <tr key={product.id} className="hover:bg-gray-50 transition">
                      <td className="px-3 py-2.5 font-mono text-xs">{product.sku}</td>
                      <td className="px-3 py-2.5 font-medium">{product.name}</td>
                      <td className="px-3 py-2.5 text-gray-500">{product.category || '—'}</td>
                      <td className="px-3 py-2.5 text-gray-500">{product.style || '—'}</td>
                      <td className="px-3 py-2.5 text-gray-500">{product.color || '—'}</td>
                      <td className="px-3 py-2.5 text-right">
                        {product.priceCents != null
                          ? formatCurrency(product.priceCents)
                          : `$${product.price ?? 0}`}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <span
                          className={`inline-flex items-center gap-1 ${
                            isLowStock ? 'text-red-600 font-semibold' : ''
                          }`}
                        >
                          {isLowStock && (
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01" />
                            </svg>
                          )}
                          {product.stock ?? 0}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <div className="flex items-center justify-center gap-1">
                          {canEdit && (
                            <>
                              <button
                                onClick={() => openEditForm(product)}
                                className="p-1.5 text-brand-600 hover:bg-brand-50 rounded transition"
                                title="編輯 (Edit)"
                              >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                </svg>
                              </button>
                              <button
                                onClick={() => openRestockModal(product)}
                                className="p-1.5 text-leather-500 hover:bg-leather-50 rounded transition"
                                title="補貨 (Restock)"
                              >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                                </svg>
                              </button>
                              <button
                                onClick={() => requestDeleteProduct(product)}
                                className="p-1.5 text-red-500 hover:bg-red-50 rounded transition"
                                title="刪除 (Delete)"
                              >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                </svg>
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* 分頁：載入更多 */}
          {hasMore && (
            <div className="mt-4 text-center">
              <button
                onClick={() => loadProducts(false)}
                disabled={loading}
                className="px-6 py-2 text-sm font-medium text-brand-600 border border-brand-300 hover:bg-brand-50 rounded-lg transition disabled:opacity-50"
              >
                {loading ? '載入中...' : '載入更多 (Load More)'}
              </button>
            </div>
          )}

          {filteredProducts.length === 0 && !loading && (
            <p className="text-center text-gray-400 py-12">
              無符合條件的商品 (No matching products)
            </p>
          )}
        </>
      )}

      {/* ============================================================ */}
      {/* 商品表單 Modal */}
      {/* ============================================================ */}
      {formOpen && (
        <div className="fixed inset-0 z-[8000] flex items-center justify-center">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setFormOpen(false)}
          />
          <div className="relative bg-white rounded-xl shadow-2xl max-w-lg w-full mx-4 p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold text-gray-800 mb-4">
              {editingProduct ? '編輯商品 (Edit Product)' : '新增商品 (Add Product)'}
            </h2>

            <div className="space-y-3">
              {/* SKU */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  SKU <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={formData.sku}
                  onChange={(e) => handleFormChange('sku', e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  placeholder="例：BF-001"
                />
              </div>

              {/* 名稱 */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  名稱 (Name) <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => handleFormChange('name', e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
                />
              </div>

              {/* 分類 */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  分類 (Category)
                </label>
                <select
                  value={formData.category}
                  onChange={(e) => handleFormChange('category', e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
                >
                  <option value="">未分類</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </div>

              {/* 款式 + 顏色 */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    款式 (Style)
                  </label>
                  <input
                    type="text"
                    value={formData.style}
                    onChange={(e) => handleFormChange('style', e.target.value)}
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    顏色 (Color)
                  </label>
                  <input
                    type="text"
                    value={formData.color}
                    onChange={(e) => handleFormChange('color', e.target.value)}
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* 價格 + 庫存 */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    價格 (Price) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.price}
                    onChange={(e) => handleFormChange('price', e.target.value)}
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    庫存 (Stock) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={formData.stock}
                    onChange={(e) => handleFormChange('stock', e.target.value)}
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
                    placeholder="0"
                  />
                </div>
              </div>

              {/* 套組選項 */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  套組選項 (Set Options)
                </label>
                <textarea
                  value={formData.setOptions}
                  onChange={(e) => handleFormChange('setOptions', e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  placeholder="例：A+B+C 組合"
                />
              </div>
            </div>

            {/* 按鈕列 */}
            <div className="flex justify-end gap-3 mt-6">
              <button
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 text-sm text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg transition"
              >
                取消 (Cancel)
              </button>
              <button
                onClick={handleSaveProduct}
                className="px-4 py-2 text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 rounded-lg transition"
              >
                儲存 (Save)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* 補貨 Modal */}
      {/* ============================================================ */}
      {restockTarget && (
        <div className="fixed inset-0 z-[8000] flex items-center justify-center">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setRestockTarget(null)}
          />
          <div className="relative bg-white rounded-xl shadow-2xl max-w-sm w-full mx-4 p-6">
            <h2 className="text-lg font-bold text-gray-800 mb-2">
              補貨 (Restock)
            </h2>
            <p className="text-sm text-gray-500 mb-4">
              {restockTarget.name} — 目前庫存：{restockTarget.stock ?? 0}
            </p>
            <input
              type="number"
              min="1"
              step="1"
              value={restockQty}
              onChange={(e) => setRestockQty(e.target.value)}
              placeholder="輸入補貨數量 (Quantity)"
              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-500 focus:outline-none mb-4"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && handleRestock()}
            />
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setRestockTarget(null)}
                className="px-4 py-2 text-sm text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg"
              >
                取消 (Cancel)
              </button>
              <button
                onClick={handleRestock}
                className="px-4 py-2 text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 rounded-lg"
              >
                確認補貨 (Confirm)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* 確認對話框 */}
      {/* ============================================================ */}
      <ConfirmDialog
        isOpen={confirmDialog.isOpen}
        title={confirmDialog.title}
        message={confirmDialog.message}
        variant={confirmDialog.variant}
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
        confirmText="確認刪除 (Delete)"
        cancelText="取消 (Cancel)"
      />
    </div>
  );
}
