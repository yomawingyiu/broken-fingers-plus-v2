/**
 * POS 收銀主畫面 (Point of Sale Main Screen)
 *
 * 修復項目：
 * - C4: 整數分計算貨幣 (避免浮點數誤差)
 * - C5: 結帳時原子性扣減庫存 (Firestore batch)
 * - C6: 儲值金原子性扣減 (Firestore transaction)
 * - C7: 防止重複提交 (isProcessing 鎖)
 * - 移除 window.alert / window.prompt，改用 Toast 與 Modal
 * - 加入鍵盤快捷鍵 (Enter 搜尋, Escape 關閉, F2 結帳)
 * - 離線偵測與離線指示器
 * - 真正的角色權限檢查
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Search, ShoppingBag, X, Plus, Minus, Trash2, User, Tag,
  CreditCard, Wallet, AlertCircle, WifiOff, RefreshCw,
} from 'lucide-react';

import {
  toCents, toDollars, formatCurrency,
  calculateSubtotal, calculateDiscount, calculateTotal,
} from '../../utils/currency.js';
import { validateTransaction, generateSecureId } from '../../utils/validation.js';
import { hasPermission, PERMISSIONS } from '../../utils/auth.js';
import { logAudit, ACTION_TYPES } from '../../utils/audit.js';

import * as txService from '../../services/transactionService.js';
import * as productService from '../../services/productService.js';
import * as customerService from '../../services/customerService.js';
import { getSessionInfo } from '../../services/authService.js';

import { useToast } from '../common/Toast.jsx';
import ConfirmDialog from '../common/ConfirmDialog.jsx';

const SELECTION_EXPIRY_MS = 12 * 60 * 60 * 1000; // 12 小時
const CART_KEY = 'bf_pos_cart';
const CUSTOMER_KEY = 'bf_pos_customer';
const MARKET_KEY = 'bf_market_id';
const STAFF_KEY = 'bf_staff_id';
const SELECTION_TIME_KEY = 'bf_selection_time';

export default function POS() {
  const toast = useToast();

  // ───── 主要狀態 ─────
  const [session, setSession] = useState(null);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [markets, setMarkets] = useState([]);
  const [staff, setStaff] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [discountRules, setDiscountRules] = useState([]);
  const [bulletin, setBulletin] = useState('');

  const [cart, setCart] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [marketId, setMarketId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [appliedCredit, setAppliedCredit] = useState(0);

  // ───── UI 狀態 ─────
  const [loading, setLoading] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false); // C7: 防止重複提交
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [pendingPayment, setPendingPayment] = useState(null);
  const [restockTarget, setRestockTarget] = useState(null);
  const [restockAmount, setRestockAmount] = useState('');
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  const searchInputRef = useRef(null);

  // ───── 初次載入 ─────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const sessionInfo = await getSessionInfo();
        if (cancelled) return;
        setSession(sessionInfo);

        const [prodList, catList, custList, mktList, stfList, pmList, ruleList, blt] =
          await Promise.allSettled([
            productService.getProducts(),
            productService.getCategories(),
            customerService.getCustomers(),
            productService.getMarkets(),
            productService.getStaff(),
            productService.getPaymentMethods(),
            productService.getDiscountRules(),
            productService.getBulletin(),
          ]);

        if (cancelled) return;

        const unwrap = (r, fallback = []) =>
          r.status === 'fulfilled' ? r.value : fallback;

        setProducts(unwrap(prodList));
        setCategories(unwrap(catList));
        setCustomers(unwrap(custList));
        setMarkets(unwrap(mktList));
        setStaff(unwrap(stfList));
        setPaymentMethods(unwrap(pmList));
        setDiscountRules(unwrap(ruleList));
        setBulletin(unwrap(blt, ''));

        // 顯示部分載入失敗
        const failures = [prodList, catList, custList, mktList, stfList].filter(
          (r) => r.status === 'rejected'
        );
        if (failures.length > 0) {
          toast.warning(
            `${failures.length} 項資料載入失敗 (${failures.length} data sources failed)`
          );
        }
      } catch (err) {
        toast.error(`初始化失敗：${err.message}`);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // ───── 還原本地狀態 (購物車、客戶、市集、員工) ─────
  useEffect(() => {
    try {
      const savedCart = localStorage.getItem(CART_KEY);
      if (savedCart) setCart(JSON.parse(savedCart));

      const savedCustomer = localStorage.getItem(CUSTOMER_KEY);
      if (savedCustomer) setSelectedCustomer(JSON.parse(savedCustomer));

      const selectionTime = parseInt(localStorage.getItem(SELECTION_TIME_KEY) || '0', 10);
      if (Date.now() - selectionTime < SELECTION_EXPIRY_MS) {
        const m = localStorage.getItem(MARKET_KEY);
        const s = localStorage.getItem(STAFF_KEY);
        if (m) setMarketId(m);
        if (s) setStaffId(s);
      }
    } catch (err) {
      console.warn('Failed to restore POS state:', err);
    }
  }, []);

  // ───── 持久化購物車 ─────
  useEffect(() => {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch (e) {
      // localStorage 已滿
    }
  }, [cart]);

  useEffect(() => {
    if (selectedCustomer) {
      localStorage.setItem(CUSTOMER_KEY, JSON.stringify(selectedCustomer));
    } else {
      localStorage.removeItem(CUSTOMER_KEY);
    }
  }, [selectedCustomer]);

  useEffect(() => {
    if (marketId && staffId) {
      localStorage.setItem(MARKET_KEY, marketId);
      localStorage.setItem(STAFF_KEY, staffId);
      localStorage.setItem(SELECTION_TIME_KEY, Date.now().toString());
    }
  }, [marketId, staffId]);

  // ───── 離線偵測 ─────
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      toast.success('已連接網路 (Back online)');
    };
    const onOffline = () => {
      setIsOnline(false);
      toast.warning('離線模式 — 交易將暫存於本機 (Offline mode)');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [toast]);

  // ───── 鍵盤快捷鍵 ─────
  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape') {
        setShowPaymentModal(false);
        setShowConfirmModal(false);
        setRestockTarget(null);
      } else if (e.key === 'F2' && cart.length > 0 && !isProcessing) {
        e.preventDefault();
        handleCheckoutClick();
      } else if (e.key === '/' && document.activeElement.tagName !== 'INPUT') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart.length, isProcessing]);

  // ───── 計算總額 (使用整數分) ─────
  const totals = useMemo(() => {
    const subtotalCents = calculateSubtotal(cart);
    const matchingRule = discountRules
      .filter((r) => cart.length >= (r.minQuantity || 0))
      .sort((a, b) => (b.minQuantity || 0) - (a.minQuantity || 0))[0];
    const discountCents = matchingRule
      ? calculateDiscount(subtotalCents, matchingRule)
      : 0;
    const creditCents = toCents(appliedCredit);
    const depositCents = cart.reduce(
      (sum, item) => sum + toCents(item.deposit || 0) * (item.quantity || 1),
      0
    );
    const result = calculateTotal({
      subtotalCents,
      discountCents,
      creditCents,
      depositCents,
    });
    return {
      subtotalCents,
      discountCents,
      creditCents,
      depositCents,
      ...result,
      matchingRule,
    };
  }, [cart, discountRules, appliedCredit]);

  const formattedSubtotal = formatCurrency(totals.subtotalCents);
  const formattedDiscount = formatCurrency(totals.discountCents);
  const formattedTotal = formatCurrency(totals.totalCents);
  const formattedOutstanding = formatCurrency(totals.outstandingCents);

  // ───── 加入購物車 ─────
  const addToCart = useCallback(
    (product, setOption = null) => {
      if (!product) return;

      // 庫存檢查
      if (product.type === 'product' && (product.stock || 0) <= 0) {
        toast.error(`${product.name} 已售完 (Out of stock)`);
        return;
      }

      const cartId = generateSecureId();
      const item = {
        cartId,
        productId: product.id,
        type: product.type || 'product',
        name: product.name,
        sku: product.id,
        price: setOption ? setOption.price : product.price,
        quantity: 1,
        category: product.category,
        deposit: 0,
        setOption: setOption?.name || null,
      };
      setCart((prev) => [...prev, item]);
    },
    [toast]
  );

  // ───── 變更購物車項目 ─────
  const updateCartItem = useCallback(
    (cartId, updates) => {
      setCart((prev) =>
        prev.map((item) => {
          if (item.cartId !== cartId) return item;
          const merged = { ...item, ...updates };

          // 數量驗證
          if (merged.quantity != null) {
            const q = parseInt(merged.quantity, 10);
            if (isNaN(q) || q < 1) merged.quantity = 1;
            else merged.quantity = q;

            // 庫存檢查
            const product = products.find((p) => p.id === merged.productId);
            if (
              product &&
              merged.type === 'product' &&
              merged.quantity > (product.stock || 0)
            ) {
              toast.warning(
                `${merged.name} 庫存只剩 ${product.stock} 件 (Stock limit)`
              );
              merged.quantity = product.stock || 1;
            }
          }

          // 價格驗證 (不允許負數)
          if (merged.price != null) {
            const p = parseFloat(merged.price);
            if (isNaN(p) || p < 0) merged.price = 0;
            else merged.price = p;
          }

          // 訂金驗證 (0 至 單價)
          if (merged.deposit != null) {
            let d = parseFloat(merged.deposit);
            if (isNaN(d) || d < 0) d = 0;
            if (d > merged.price) d = merged.price;
            merged.deposit = d;
          }

          return merged;
        })
      );
    },
    [products, toast]
  );

  const removeCartItem = useCallback((cartId) => {
    setCart((prev) => prev.filter((item) => item.cartId !== cartId));
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
    setSelectedCustomer(null);
    setAppliedCredit(0);
    localStorage.removeItem(CART_KEY);
    localStorage.removeItem(CUSTOMER_KEY);
  }, []);

  // ───── 結帳流程 ─────
  const handleCheckoutClick = useCallback(() => {
    if (!marketId || !staffId) {
      toast.error('請先選擇市集與銷售員 (Please select market and staff)');
      return;
    }
    if (cart.length === 0) {
      toast.error('購物車是空的 (Cart is empty)');
      return;
    }

    // 驗證
    const validation = validateTransaction({
      items: cart,
      totalAmount: toDollars(totals.totalCents),
      marketId,
      staffId,
    });
    if (!validation.valid) {
      toast.error(`驗證失敗：${validation.errors.join(', ')}`);
      return;
    }

    setShowPaymentModal(true);
  }, [marketId, staffId, cart, totals, toast]);

  const handlePaymentMethodSelect = useCallback(
    (method) => {
      // Store Credit 特殊驗證
      if (method.code === 'STORE_CREDIT') {
        if (!selectedCustomer) {
          toast.error('儲值金支付需要選擇客戶 (Customer required)');
          return;
        }
        const availableCredit = toCents(selectedCustomer.credit || 0);
        if (availableCredit < totals.totalCents) {
          toast.error(
            `儲值金不足。可用：${formatCurrency(availableCredit)} (Insufficient credit)`
          );
          return;
        }
      }

      setPendingPayment(method);
      setShowPaymentModal(false);
      setShowConfirmModal(true);
    },
    [selectedCustomer, totals.totalCents, toast]
  );

  const handleConfirmPayment = useCallback(async () => {
    if (isProcessing) return; // C7: 防止重複提交
    if (!pendingPayment) return;

    setIsProcessing(true);
    try {
      // 即時庫存重新檢查
      const stockCheck = await productService.checkStockAvailability(
        cart.filter((i) => i.type === 'product')
      );
      if (!stockCheck.ok) {
        toast.error(`庫存不足：${stockCheck.message}`);
        setIsProcessing(false);
        setShowConfirmModal(false);
        return;
      }

      // 處理結帳 (原子性 batch)
      const transaction = await txService.processCheckout({
        items: cart,
        customer: selectedCustomer,
        paymentMethod: pendingPayment.code,
        appliedCredit: totals.creditCents,
        subtotalCents: totals.subtotalCents,
        discountCents: totals.discountCents,
        totalCents: totals.totalCents,
        outstandingCents: totals.outstandingCents,
        marketId,
        staffId,
      });

      // 稽核記錄
      await logAudit(
        ACTION_TYPES.TRANSACTION_CREATED,
        {
          transactionId: transaction.id,
          totalCents: totals.totalCents,
          paymentMethod: pendingPayment.code,
          itemCount: cart.length,
        },
        { staffId, marketId }
      );

      toast.success(
        `交易完成 ${transaction.id} (${formattedTotal})`
      );

      clearCart();
      setShowConfirmModal(false);
      setPendingPayment(null);

      // 重新載入產品 (庫存已更新)
      const fresh = await productService.getProducts();
      setProducts(fresh);
    } catch (err) {
      console.error('Checkout failed:', err);
      toast.error(`結帳失敗：${err.message || '未知錯誤'}`);
    } finally {
      setIsProcessing(false);
    }
  }, [
    isProcessing,
    pendingPayment,
    cart,
    selectedCustomer,
    totals,
    marketId,
    staffId,
    formattedTotal,
    clearCart,
    toast,
  ]);

  // ───── 補貨功能 (取代 window.prompt) ─────
  const handleRestock = useCallback(async () => {
    if (!hasPermission(session?.role, PERMISSIONS.MANAGE_INVENTORY)) {
      toast.error('權限不足 (Insufficient permissions)');
      return;
    }
    const amount = parseInt(restockAmount, 10);
    if (isNaN(amount) || amount <= 0) {
      toast.error('請輸入有效數量 (Invalid quantity)');
      return;
    }
    try {
      await productService.restockProduct(restockTarget.id, amount, {
        staffId,
        marketId,
      });
      toast.success(`已補貨 ${amount} 件 (Restocked)`);
      const fresh = await productService.getProducts();
      setProducts(fresh);
      setRestockTarget(null);
      setRestockAmount('');
    } catch (err) {
      toast.error(`補貨失敗：${err.message}`);
    }
  }, [restockAmount, restockTarget, session, staffId, marketId, toast]);

  // ───── 篩選產品 ─────
  const filteredProducts = useMemo(() => {
    let list = products;
    if (selectedCategory) {
      list = list.filter((p) => p.category === selectedCategory);
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (p) =>
          p.id?.toLowerCase().includes(q) ||
          p.name?.toLowerCase().includes(q)
      );
    }
    return list;
  }, [products, selectedCategory, searchQuery]);

  // ───── 渲染 ─────
  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <RefreshCw className="animate-spin text-brand-600" size={48} />
      </div>
    );
  }

  const setupComplete = marketId && staffId;

  return (
    <div className="flex h-screen bg-brand-50">
      {/* 離線指示器 */}
      {!isOnline && (
        <div className="fixed top-0 left-0 right-0 bg-orange-500 text-white text-center py-2 z-50">
          <WifiOff className="inline mr-2" size={16} />
          離線模式 — 部分功能受限 (Offline mode — limited features)
        </div>
      )}

      {/* 主畫面 */}
      <div className="flex-1 overflow-y-auto p-6">
        {/* 公告 */}
        {bulletin && (
          <div className="mb-4 p-4 bg-leather-100 border-l-4 border-leather-500 rounded">
            <p className="text-brand-900">📢 {bulletin}</p>
          </div>
        )}

        {/* 搜尋列 */}
        <div className="mb-4 flex gap-2">
          <button
            onClick={() => setSelectedCategory(null)}
            className="p-3 bg-leather-500 text-white rounded-lg hover:bg-leather-600"
            title="首頁 Home"
          >
            <ShoppingBag size={20} />
          </button>
          <div className="flex-1 relative">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-400"
              size={18}
            />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="輸入貨號 SKU 搜尋產品 (Enter SKU)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-3 rounded-lg border border-brand-200 focus:border-leather-500 focus:outline-none"
            />
          </div>
        </div>

        {/* 分類網格 */}
        {!selectedCategory && !searchQuery && (
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.name)}
                className="p-6 bg-white rounded-xl shadow-sm hover:shadow-md transition border border-brand-100"
              >
                <div className="text-4xl mb-2">{cat.icon || '📦'}</div>
                <div className="font-semibold text-brand-900">{cat.name}</div>
                <div className="text-sm text-brand-500">
                  {products.filter((p) => p.category === cat.name).length} Items
                </div>
              </button>
            ))}
          </div>
        )}

        {/* 產品列表 */}
        {(selectedCategory || searchQuery) && (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            {filteredProducts.map((p) => (
              <div
                key={p.id}
                className="p-4 bg-white rounded-lg shadow-sm border border-brand-100"
              >
                <div className="font-semibold text-brand-900 truncate">{p.name}</div>
                <div className="text-xs text-brand-500 mb-2">{p.id}</div>
                <div className="flex justify-between items-center mb-2">
                  <span className="font-bold text-leather-600">
                    {formatCurrency(toCents(p.price))}
                  </span>
                  <span
                    className={`text-xs ${
                      (p.stock || 0) <= 0
                        ? 'text-red-600'
                        : (p.stock || 0) < 5
                        ? 'text-orange-600'
                        : 'text-brand-500'
                    }`}
                  >
                    庫存 {p.stock || 0}
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => addToCart(p)}
                    disabled={(p.stock || 0) <= 0}
                    className="flex-1 py-2 bg-leather-500 text-white rounded hover:bg-leather-600 disabled:bg-brand-200 disabled:cursor-not-allowed text-sm"
                  >
                    加入 Add
                  </button>
                  {hasPermission(session?.role, PERMISSIONS.MANAGE_INVENTORY) && (
                    <button
                      onClick={() => setRestockTarget(p)}
                      className="px-3 py-2 bg-brand-100 text-brand-700 rounded hover:bg-brand-200 text-sm"
                      title="補貨 Restock"
                    >
                      <Plus size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 右側面板：購物車 / 設定 */}
      <div className="w-96 bg-white border-l border-brand-200 flex flex-col">
        {!setupComplete ? (
          // 市集 / 員工選擇
          <div className="p-6">
            <div className="bg-leather-500 text-white p-4 rounded-t-lg">
              <h2 className="font-bold">開始營業：請先選擇市集與銷售員</h2>
            </div>
            <div className="bg-white p-4 rounded-b-lg border border-leather-200 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-brand-700 mb-1">
                  選擇市集 MARKET
                </label>
                <select
                  value={marketId}
                  onChange={(e) => setMarketId(e.target.value)}
                  className="w-full p-3 border border-brand-200 rounded-lg"
                >
                  <option value="">請選擇...</option>
                  {markets.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-brand-700 mb-1">
                  選擇人員 STAFF
                </label>
                <select
                  value={staffId}
                  onChange={(e) => setStaffId(e.target.value)}
                  className="w-full p-3 border border-brand-200 rounded-lg"
                >
                  <option value="">請選擇...</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* 客戶選擇 */}
            <div className="p-4 border-b border-brand-100">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <User size={18} className="text-brand-500" />
                  <span className="font-semibold text-sm">
                    {selectedCustomer?.name || '未選擇客戶 (No customer)'}
                  </span>
                </div>
                {selectedCustomer && (
                  <button onClick={() => setSelectedCustomer(null)}>
                    <X size={16} className="text-brand-400" />
                  </button>
                )}
              </div>
              {selectedCustomer && (
                <div className="text-xs text-brand-500 mt-1">
                  儲值金: {formatCurrency(toCents(selectedCustomer.credit || 0))}
                </div>
              )}
            </div>

            {/* 購物車 */}
            <div className="flex-1 overflow-y-auto p-4">
              {cart.length === 0 ? (
                <div className="text-center text-brand-400 mt-12">
                  <ShoppingBag size={48} className="mx-auto mb-2 opacity-30" />
                  <p>購物車為空 (Cart is empty)</p>
                  <p className="text-xs mt-2">按 / 搜尋產品</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {cart.map((item) => (
                    <div
                      key={item.cartId}
                      className="p-3 bg-brand-50 rounded-lg"
                    >
                      <div className="flex justify-between items-start mb-2">
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-sm truncate">
                            {item.name}
                          </div>
                          <div className="text-xs text-brand-500">
                            {item.sku}
                          </div>
                        </div>
                        <button
                          onClick={() => removeCartItem(item.cartId)}
                          className="text-red-500 ml-2"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() =>
                            updateCartItem(item.cartId, {
                              quantity: item.quantity - 1,
                            })
                          }
                          className="w-7 h-7 bg-white rounded border"
                        >
                          <Minus size={12} className="mx-auto" />
                        </button>
                        <input
                          type="number"
                          min="1"
                          value={item.quantity}
                          onChange={(e) =>
                            updateCartItem(item.cartId, {
                              quantity: e.target.value,
                            })
                          }
                          className="w-12 text-center border rounded"
                        />
                        <button
                          onClick={() =>
                            updateCartItem(item.cartId, {
                              quantity: item.quantity + 1,
                            })
                          }
                          className="w-7 h-7 bg-white rounded border"
                        >
                          <Plus size={12} className="mx-auto" />
                        </button>
                        <div className="ml-auto font-bold text-leather-600">
                          {formatCurrency(toCents(item.price) * item.quantity)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 總計 */}
            <div className="p-4 border-t border-brand-200 bg-brand-50">
              <div className="space-y-1 text-sm mb-3">
                <div className="flex justify-between">
                  <span>小計 Subtotal</span>
                  <span>{formattedSubtotal}</span>
                </div>
                {totals.discountCents > 0 && (
                  <div className="flex justify-between text-green-600">
                    <span>折扣 Discount</span>
                    <span>-{formattedDiscount}</span>
                  </div>
                )}
                {totals.creditCents > 0 && (
                  <div className="flex justify-between text-leather-600">
                    <span>儲值金 Credit</span>
                    <span>-{formatCurrency(totals.creditCents)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-lg pt-2 border-t border-brand-200">
                  <span>總計 Total</span>
                  <span className="text-leather-600">{formattedTotal}</span>
                </div>
                {totals.outstandingCents > 0 && (
                  <div className="flex justify-between text-orange-600 text-xs">
                    <span>未付餘額 Outstanding</span>
                    <span>{formattedOutstanding}</span>
                  </div>
                )}
              </div>
              <button
                onClick={handleCheckoutClick}
                disabled={cart.length === 0 || isProcessing}
                className="w-full py-3 bg-leather-500 text-white rounded-lg font-bold hover:bg-leather-600 disabled:bg-brand-200 disabled:cursor-not-allowed"
              >
                {isProcessing ? '處理中... Processing...' : '結帳 Checkout (F2)'}
              </button>
            </div>
          </>
        )}
      </div>

      {/* 付款方式 Modal */}
      {showPaymentModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-40">
          <div className="bg-white rounded-xl p-6 max-w-md w-full">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-xl font-bold">選擇付款方式 (Payment Method)</h3>
              <button onClick={() => setShowPaymentModal(false)}>
                <X />
              </button>
            </div>
            <div className="text-2xl font-bold text-leather-600 text-center mb-4">
              {formattedTotal}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {paymentMethods.map((m) => (
                <button
                  key={m.code}
                  onClick={() => handlePaymentMethodSelect(m)}
                  className="p-4 border-2 border-brand-200 rounded-lg hover:border-leather-500 hover:bg-leather-50"
                >
                  <CreditCard className="mx-auto mb-2 text-brand-600" />
                  <div className="font-semibold">{m.name}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 確認結帳 Modal */}
      <ConfirmDialog
        isOpen={showConfirmModal}
        title="確認交易 (Confirm Transaction)"
        message={
          <div>
            <div className="text-3xl font-bold text-leather-600 text-center my-4">
              {formattedTotal}
            </div>
            <p className="text-center text-brand-700">
              付款方式：{pendingPayment?.name}
            </p>
            <p className="text-center text-sm text-brand-500 mt-2">
              {cart.length} 件商品 · {selectedCustomer?.name || '無客戶'}
            </p>
          </div>
        }
        confirmText={isProcessing ? '處理中...' : '確認 Confirm'}
        cancelText="取消 Cancel"
        variant="info"
        onConfirm={handleConfirmPayment}
        onCancel={() => {
          setShowConfirmModal(false);
          setPendingPayment(null);
        }}
        confirmDisabled={isProcessing}
      />

      {/* 補貨 Modal */}
      <ConfirmDialog
        isOpen={!!restockTarget}
        title={`補貨 Restock — ${restockTarget?.name || ''}`}
        message={
          <div>
            <p className="mb-2">目前庫存：{restockTarget?.stock || 0}</p>
            <input
              type="number"
              min="1"
              value={restockAmount}
              onChange={(e) => setRestockAmount(e.target.value)}
              placeholder="補貨數量 Quantity"
              className="w-full p-3 border border-brand-200 rounded-lg"
              autoFocus
            />
          </div>
        }
        confirmText="確認補貨"
        cancelText="取消"
        variant="info"
        onConfirm={handleRestock}
        onCancel={() => {
          setRestockTarget(null);
          setRestockAmount('');
        }}
      />
    </div>
  );
}
