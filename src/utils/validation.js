/**
 * BROKEN FINGERS PLUS v2 - 輸入驗證工具模組
 *
 * 修正問題：缺少輸入驗證、弱 ID 生成
 * 解決方案：統一驗證所有輸入資料，使用 crypto.randomUUID() 生成安全 ID
 *
 * @module validation
 */

/** 允許的員工角色 */
const ALLOWED_ROLES = ['admin', 'manager', 'cashier'];

/** 允許的付款方式 */
const ALLOWED_PAYMENT_METHODS = ['cash', 'octopus', 'payme', 'fps', 'credit_card', 'wechat', 'alipay', 'mixed'];

/** 備份資料必要的頂層鍵 */
const REQUIRED_BACKUP_KEYS = ['products', 'customers', 'transactions', 'version'];

/**
 * 清理輸入字串：去除前後空白、限制長度、移除控制字元
 * @param {string} str - 輸入字串
 * @param {number} [maxLength=500] - 最大長度
 * @returns {string} 清理後的字串
 */
export function sanitizeInput(str, maxLength = 500) {
  if (typeof str !== 'string') {
    return '';
  }
  // 移除控制字元（保留換行和 Tab）
  const cleaned = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  return cleaned.trim().slice(0, maxLength);
}

/**
 * 驗證電郵地址格式
 * @param {string} email - 電郵地址
 * @returns {boolean} 是否有效
 */
export function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  // RFC 5322 簡化版正則
  const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
  return emailRegex.test(email.trim());
}

/**
 * 驗證香港電話號碼格式（8位數字）
 * @param {string} phone - 電話號碼
 * @returns {boolean} 是否有效
 */
export function isValidHKPhone(phone) {
  if (typeof phone !== 'string') return false;
  // 移除空格、破折號、括號、加號
  const cleaned = phone.replace(/[\s\-()+ ]/g, '');
  // 支援帶有或不帶 852 國碼的 8 位數號碼
  const phoneRegex = /^(852)?[2-9]\d{7}$/;
  return phoneRegex.test(cleaned);
}

/**
 * 生成安全唯一 ID（取代 Date.now()）
 * @returns {string} UUID v4 字串
 */
export function generateSecureId() {
  return crypto.randomUUID();
}

/**
 * 驗證商品資料
 * @param {Object} product - 商品物件
 * @returns {{valid: boolean, errors: string[]}} 驗證結果
 */
export function validateProduct(product) {
  const errors = [];

  if (!product || typeof product !== 'object') {
    return { valid: false, errors: ['商品資料無效'] };
  }

  // ID 或 SKU 驗證
  if (!product.id && !product.sku) {
    errors.push('商品 ID 或 SKU 不可為空');
  }
  if (product.sku && typeof product.sku === 'string' && product.sku.trim().length === 0) {
    errors.push('商品 SKU 不可為空字串');
  }

  // 名稱驗證
  if (!product.name || typeof product.name !== 'string' || product.name.trim().length === 0) {
    errors.push('商品名稱不可為空');
  }

  // 價格驗證（以分為單位或元為單位）
  const price = product.priceCents ?? product.price;
  if (price === undefined || price === null || typeof price !== 'number' || !Number.isFinite(price) || price < 0) {
    errors.push('商品價格必須為非負數');
  }

  // 庫存驗證
  if (product.stock !== undefined) {
    if (typeof product.stock !== 'number' || !Number.isFinite(product.stock) || product.stock < 0) {
      errors.push('商品庫存必須為非負數');
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 驗證客戶資料
 * @param {Object} customer - 客戶物件
 * @returns {{valid: boolean, errors: string[]}} 驗證結果
 */
export function validateCustomer(customer) {
  const errors = [];

  if (!customer || typeof customer !== 'object') {
    return { valid: false, errors: ['客戶資料無效'] };
  }

  // 名稱驗證
  if (!customer.name || typeof customer.name !== 'string' || customer.name.trim().length === 0) {
    errors.push('客戶名稱不可為空');
  }

  // 電話驗證
  if (customer.phone) {
    if (!isValidHKPhone(customer.phone)) {
      errors.push('電話號碼格式無效（需為香港8位數字號碼）');
    }
  }

  // 電郵驗證
  if (customer.email) {
    if (!isValidEmail(customer.email)) {
      errors.push('電郵地址格式無效');
    }
  }

  // 信用額度驗證
  if (customer.credit !== undefined) {
    const credit = Number(customer.credit);
    if (!Number.isFinite(credit) || credit < 0) {
      errors.push('客戶信用額度必須為非負數');
    }
  }
  if (customer.creditCents !== undefined) {
    const creditCents = Number(customer.creditCents);
    if (!Number.isFinite(creditCents) || creditCents < 0) {
      errors.push('客戶信用額度（分）必須為非負數');
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 驗證交易資料
 * @param {Object} transaction - 交易物件
 * @returns {{valid: boolean, errors: string[]}} 驗證結果
 */
export function validateTransaction(transaction) {
  const errors = [];

  if (!transaction || typeof transaction !== 'object') {
    return { valid: false, errors: ['交易資料無效'] };
  }

  // 商品項目驗證
  if (!Array.isArray(transaction.items) || transaction.items.length === 0) {
    errors.push('交易必須包含至少一個商品項目');
  } else {
    transaction.items.forEach((item, index) => {
      if (!item.productId && !item.name) {
        errors.push(`商品項目 ${index + 1}：缺少商品 ID 或名稱`);
      }
      const qty = Number(item.quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        errors.push(`商品項目 ${index + 1}：數量必須為正數`);
      }
      const price = Number(item.priceCents ?? item.price);
      if (!Number.isFinite(price) || price < 0) {
        errors.push(`商品項目 ${index + 1}：價格必須為非負數`);
      }
    });
  }

  // 金額驗證
  if (transaction.totalCents !== undefined) {
    if (typeof transaction.totalCents !== 'number' || transaction.totalCents < 0) {
      errors.push('交易總額必須為非負數');
    }
  }
  if (transaction.subtotalCents !== undefined) {
    if (typeof transaction.subtotalCents !== 'number' || transaction.subtotalCents < 0) {
      errors.push('交易小計必須為非負數');
    }
  }

  // 付款方式驗證
  if (transaction.paymentMethod) {
    if (!ALLOWED_PAYMENT_METHODS.includes(transaction.paymentMethod)) {
      errors.push(`無效的付款方式：${transaction.paymentMethod}（允許的方式：${ALLOWED_PAYMENT_METHODS.join(', ')}）`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 驗證員工資料
 * @param {Object} staff - 員工物件
 * @returns {{valid: boolean, errors: string[]}} 驗證結果
 */
export function validateStaff(staff) {
  const errors = [];

  if (!staff || typeof staff !== 'object') {
    return { valid: false, errors: ['員工資料無效'] };
  }

  if (!staff.name || typeof staff.name !== 'string' || staff.name.trim().length === 0) {
    errors.push('員工名稱不可為空');
  }

  if (!staff.role || !ALLOWED_ROLES.includes(staff.role)) {
    errors.push(`員工角色無效（允許的角色：${ALLOWED_ROLES.join(', ')}）`);
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 驗證市集資料
 * @param {Object} market - 市集物件
 * @returns {{valid: boolean, errors: string[]}} 驗證結果
 */
export function validateMarket(market) {
  const errors = [];

  if (!market || typeof market !== 'object') {
    return { valid: false, errors: ['市集資料無效'] };
  }

  if (!market.name || typeof market.name !== 'string' || market.name.trim().length === 0) {
    errors.push('市集名稱不可為空');
  }

  if (!market.location || typeof market.location !== 'string' || market.location.trim().length === 0) {
    errors.push('市集地點不可為空');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 驗證備份資料架構（用於還原備份時）
 * @param {Object} data - 備份資料
 * @returns {{valid: boolean, errors: string[]}} 驗證結果
 */
export function validateBackupData(data) {
  const errors = [];

  if (!data || typeof data !== 'object') {
    return { valid: false, errors: ['備份資料格式無效'] };
  }

  // 檢查必要的頂層鍵
  for (const key of REQUIRED_BACKUP_KEYS) {
    if (!(key in data)) {
      errors.push(`備份資料缺少必要欄位：${key}`);
    }
  }

  // 版本驗證
  if (data.version && typeof data.version !== 'string' && typeof data.version !== 'number') {
    errors.push('備份版本格式無效');
  }

  // 驗證商品列表
  if (data.products) {
    if (!Array.isArray(data.products)) {
      errors.push('商品資料必須為陣列');
    } else {
      data.products.forEach((product, index) => {
        const result = validateProduct(product);
        if (!result.valid) {
          errors.push(`商品 ${index + 1}：${result.errors.join('; ')}`);
        }
      });
    }
  }

  // 驗證客戶列表
  if (data.customers) {
    if (!Array.isArray(data.customers)) {
      errors.push('客戶資料必須為陣列');
    } else {
      data.customers.forEach((customer, index) => {
        const result = validateCustomer(customer);
        if (!result.valid) {
          errors.push(`客戶 ${index + 1}：${result.errors.join('; ')}`);
        }
      });
    }
  }

  // 驗證交易列表
  if (data.transactions) {
    if (!Array.isArray(data.transactions)) {
      errors.push('交易資料必須為陣列');
    } else {
      data.transactions.forEach((transaction, index) => {
        const result = validateTransaction(transaction);
        if (!result.valid) {
          errors.push(`交易 ${index + 1}：${result.errors.join('; ')}`);
        }
      });
    }
  }

  return { valid: errors.length === 0, errors };
}
