/**
 * BROKEN FINGERS PLUS v2 - 貨幣計算工具模組
 *
 * 修正問題：浮點數運算導致金額計算錯誤
 * 解決方案：所有金額以整數「分」(cents) 進行計算，避免浮點數精度問題
 *
 * @module currency
 */

/**
 * 將元轉換為分（整數）
 * @param {number} dollars - 元金額
 * @returns {number} 分金額（整數）
 * @throws {TypeError} 如果輸入不是有效數字
 */
export function toCents(dollars) {
  if (typeof dollars !== 'number' || !Number.isFinite(dollars)) {
    throw new TypeError(`無效金額：${dollars}`);
  }
  return Math.round(dollars * 100);
}

/**
 * 將分轉換為元
 * @param {number} cents - 分金額（整數）
 * @returns {number} 元金額
 * @throws {TypeError} 如果輸入不是有效整數
 */
export function toDollars(cents) {
  if (typeof cents !== 'number' || !Number.isFinite(cents)) {
    throw new TypeError(`無效分金額：${cents}`);
  }
  return cents / 100;
}

/**
 * 格式化貨幣顯示字串
 * @param {number} cents - 分金額（整數）
 * @param {string} [locale='zh-HK'] - 地區設定
 * @returns {string} 格式化後的貨幣字串，例如 "$1,234.00"
 */
export function formatCurrency(cents, locale = 'zh-HK') {
  if (typeof cents !== 'number' || !Number.isFinite(cents)) {
    return '$0.00';
  }
  const dollars = toDollars(cents);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'HKD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(dollars);
}

/**
 * 計算小計（商品項目總和）
 * @param {Array<{priceCents: number, quantity: number}>} items - 商品項目列表
 * @returns {number} 小計金額（分）
 * @throws {Error} 如果項目列表為空或格式無效
 */
export function calculateSubtotal(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('商品項目列表不可為空');
  }

  return items.reduce((sum, item) => {
    const price = Number(item.priceCents);
    const qty = Number(item.quantity);

    if (!Number.isFinite(price) || price < 0) {
      throw new Error(`無效商品價格：${item.priceCents}`);
    }
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) {
      throw new Error(`無效商品數量：${item.quantity}`);
    }

    return sum + Math.round(price * qty);
  }, 0);
}

/**
 * 計算折扣金額
 * @param {number} subtotalCents - 小計金額（分）
 * @param {Object} discountRule - 折扣規則
 * @param {('percentage'|'fixed')} discountRule.type - 折扣類型
 * @param {number} discountRule.value - 折扣值（百分比為 0-100，固定金額為分）
 * @returns {number} 折扣金額（分）
 */
export function calculateDiscount(subtotalCents, discountRule) {
  if (!discountRule || typeof discountRule !== 'object') {
    return 0;
  }

  const { type, value } = discountRule;

  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }

  if (type === 'percentage') {
    if (value > 100) {
      throw new Error('百分比折扣不可超過 100%');
    }
    return Math.round(subtotalCents * (value / 100));
  }

  if (type === 'fixed') {
    // 固定折扣不可超過小計
    return Math.min(Math.round(value), subtotalCents);
  }

  return 0;
}

/**
 * 計算交易總計
 * @param {Object} params - 計算參數
 * @param {number} params.subtotalCents - 小計金額（分）
 * @param {number} [params.discountCents=0] - 折扣金額（分）
 * @param {number} [params.creditCents=0] - 使用積分/信用額（分）
 * @param {number} [params.depositCents=0] - 已付訂金（分）
 * @returns {{totalCents: number, outstandingCents: number}} 總計與未付餘額（分）
 */
export function calculateTotal({
  subtotalCents,
  discountCents = 0,
  creditCents = 0,
  depositCents = 0,
}) {
  if (typeof subtotalCents !== 'number' || !Number.isFinite(subtotalCents)) {
    throw new TypeError('小計金額無效');
  }

  const safeSub = Math.round(subtotalCents);
  const safeDiscount = Math.round(Math.max(0, discountCents));
  const safeCredit = Math.round(Math.max(0, creditCents));
  const safeDeposit = Math.round(Math.max(0, depositCents));

  const totalCents = Math.max(0, safeSub - safeDiscount);
  const outstandingCents = Math.max(0, totalCents - safeCredit - safeDeposit);

  return { totalCents, outstandingCents };
}

/**
 * 將數值四捨五入至小數點後兩位（用於顯示）
 * @param {number} value - 數值
 * @returns {number} 四捨五入後的數值
 */
export function roundCurrency(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.round(value * 100) / 100;
}
