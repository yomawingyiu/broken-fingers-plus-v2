/**
 * BROKEN FINGERS PLUS v2 - 權限控制工具模組
 *
 * 修正問題：硬編碼憑證、缺少角色權限控制 (RBAC)
 * 解決方案：定義角色與權限對應表，統一檢查權限
 *
 * @module auth
 */

/**
 * 系統角色常量
 * @readonly
 * @enum {string}
 */
export const ROLES = Object.freeze({
  ADMIN: 'admin',
  MANAGER: 'manager',
  CASHIER: 'cashier',
});

/**
 * 權限名稱常量
 * @readonly
 * @enum {string}
 */
export const PERMISSION_NAMES = Object.freeze({
  DELETE_TRANSACTION: 'delete_transaction',
  EDIT_TRANSACTION: 'edit_transaction',
  VOID_TRANSACTION: 'void_transaction',
  MANAGE_INVENTORY: 'manage_inventory',
  MANAGE_STAFF: 'manage_staff',
  MANAGE_SETTINGS: 'manage_settings',
  RESTORE_BACKUP: 'restore_backup',
  VIEW_REPORTS: 'view_reports',
  ADJUST_CREDIT: 'adjust_credit',
});

/**
 * 角色權限對應表
 *
 * - admin：擁有所有權限
 * - manager：可管理庫存、查看報表、編輯交易、調整信用額等
 * - cashier：僅可進行基本交易操作
 *
 * @type {Record<string, Set<string>>}
 */
export const PERMISSIONS = Object.freeze({
  [ROLES.ADMIN]: new Set([
    PERMISSION_NAMES.DELETE_TRANSACTION,
    PERMISSION_NAMES.EDIT_TRANSACTION,
    PERMISSION_NAMES.VOID_TRANSACTION,
    PERMISSION_NAMES.MANAGE_INVENTORY,
    PERMISSION_NAMES.MANAGE_STAFF,
    PERMISSION_NAMES.MANAGE_SETTINGS,
    PERMISSION_NAMES.RESTORE_BACKUP,
    PERMISSION_NAMES.VIEW_REPORTS,
    PERMISSION_NAMES.ADJUST_CREDIT,
  ]),
  [ROLES.MANAGER]: new Set([
    PERMISSION_NAMES.EDIT_TRANSACTION,
    PERMISSION_NAMES.VOID_TRANSACTION,
    PERMISSION_NAMES.MANAGE_INVENTORY,
    PERMISSION_NAMES.VIEW_REPORTS,
    PERMISSION_NAMES.ADJUST_CREDIT,
  ]),
  [ROLES.CASHIER]: new Set([
    PERMISSION_NAMES.VIEW_REPORTS,
  ]),
});

/**
 * 檢查指定角色是否具有某項權限
 * @param {string} userRole - 使用者角色
 * @param {string} permission - 權限名稱
 * @returns {boolean} 是否具有該權限
 */
export function hasPermission(userRole, permission) {
  if (!userRole || typeof userRole !== 'string') {
    return false;
  }

  const role = userRole.toLowerCase();
  const rolePermissions = PERMISSIONS[role];

  if (!rolePermissions) {
    return false;
  }

  return rolePermissions.has(permission);
}

/**
 * 要求指定角色具有某項權限，否則拋出錯誤
 * @param {string} userRole - 使用者角色
 * @param {string} permission - 權限名稱
 * @throws {Error} 如果角色不具備該權限
 */
export function requirePermission(userRole, permission) {
  if (!hasPermission(userRole, permission)) {
    const roleName = userRole || '未知';
    throw new Error(
      `權限不足：角色「${roleName}」沒有「${permission}」權限`
    );
  }
}

/**
 * 檢查是否為經理或以上級別
 * @param {string} role - 使用者角色
 * @returns {boolean} 是否為經理或管理員
 */
export function isManagerOrAbove(role) {
  if (!role || typeof role !== 'string') {
    return false;
  }
  const normalized = role.toLowerCase();
  return normalized === ROLES.ADMIN || normalized === ROLES.MANAGER;
}
