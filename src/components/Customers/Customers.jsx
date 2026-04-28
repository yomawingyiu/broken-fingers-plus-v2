/**
 * 客戶管理 (Customer Management)
 *
 * 修復項目：
 * - 真正的 8 位 HK 電話格式驗證
 * - 電郵格式驗證
 * - 儲值金調整需要 manager 角色，並寫入稽核
 * - 使用 crypto.randomUUID() 產生 ID
 * - 操作按鈕始終可見 (取代 hover-only)
 * - 分頁 (50 筆/頁)
 * - 移除所有 alert()
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search, Plus, Edit2, Trash2, X, RefreshCw, User, DollarSign,
  ChevronLeft, ChevronRight,
} from 'lucide-react';

import { toCents, formatCurrency } from '../../utils/currency.js';
import {
  validateCustomer, isValidEmail, isValidHKPhone,
  generateSecureId, sanitizeInput,
} from '../../utils/validation.js';
import { hasPermission, PERMISSIONS } from '../../utils/auth.js';
import { logAudit, ACTION_TYPES } from '../../utils/audit.js';

import * as customerService from '../../services/customerService.js';
import { getSessionInfo } from '../../services/authService.js';

import { useToast } from '../common/Toast.jsx';
import ConfirmDialog from '../common/ConfirmDialog.jsx';

const PAGE_SIZE = 50;

const EMPTY_CUSTOMER = {
  id: null,
  name: '',
  phone: '',
  email: '',
  address: '',
  notes: '',
  credit: 0,
};

export default function Customers() {
  const toast = useToast();
  const [session, setSession] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState(null);
  const [originalEditing, setOriginalEditing] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const canEdit = hasPermission(session?.role, PERMISSIONS.MANAGE_CUSTOMERS || 'manage_customers');
  const canAdjustCredit = hasPermission(session?.role, PERMISSIONS.ADJUST_CREDIT);
  const canDelete = hasPermission(session?.role, PERMISSIONS.DELETE_CUSTOMER || 'delete_customer');

  useEffect(() => {
    (async () => {
      try {
        const [s, c] = await Promise.all([
          getSessionInfo(),
          customerService.getCustomers(),
        ]);
        setSession(s);
        setCustomers(c);
      } catch (err) {
        toast.error(`載入失敗：${err.message}`);
      } finally {
        setLoading(false);
      }
    })();
  }, [toast]);

  // ───── 篩選 + 分頁 ─────
  const filteredCustomers = useMemo(() => {
    if (!search) return customers;
    const q = search.toLowerCase();
    return customers.filter(
      (c) =>
        c.name?.toLowerCase().includes(q) ||
        c.phone?.includes(q) ||
        c.email?.toLowerCase().includes(q)
    );
  }, [customers, search]);

  const totalPages = Math.ceil(filteredCustomers.length / PAGE_SIZE);
  const pagedCustomers = useMemo(
    () => filteredCustomers.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
    [filteredCustomers, page]
  );

  useEffect(() => {
    if (page >= totalPages && totalPages > 0) setPage(0);
  }, [totalPages, page]);

  // ───── 開啟編輯 ─────
  const startEdit = useCallback((customer) => {
    setEditing(
      customer
        ? { ...customer }
        : { ...EMPTY_CUSTOMER, id: generateSecureId(), createdAt: Date.now() }
    );
    setOriginalEditing(customer ? { ...customer } : null);
  }, []);

  // ───── 儲存 ─────
  const handleSave = useCallback(async () => {
    if (!editing) return;

    // 完整驗證
    const validation = validateCustomer(editing);
    if (!validation.valid) {
      toast.error(`驗證失敗：${validation.errors.join('; ')}`);
      return;
    }

    // 額外格式檢查
    if (editing.email && !isValidEmail(editing.email)) {
      toast.error('電郵格式不正確');
      return;
    }
    if (editing.phone && !isValidHKPhone(editing.phone)) {
      toast.error('電話格式不正確 (需 8 位香港電話)');
      return;
    }

    // 儲值金調整需要權限
    const creditChanged =
      originalEditing &&
      Number(originalEditing.credit || 0) !== Number(editing.credit || 0);

    if (creditChanged && !canAdjustCredit) {
      toast.error('儲值金調整需要經理權限');
      return;
    }

    const cleaned = {
      ...editing,
      name: sanitizeInput(editing.name, 100),
      phone: sanitizeInput(editing.phone, 20),
      email: sanitizeInput(editing.email, 100),
      address: sanitizeInput(editing.address, 200),
      notes: sanitizeInput(editing.notes, 500),
      credit: Number(editing.credit) || 0,
    };

    try {
      if (originalEditing) {
        await customerService.updateCustomer(cleaned);
        if (creditChanged) {
          await logAudit(
            ACTION_TYPES.CREDIT_ADJUSTED,
            {
              customerId: cleaned.id,
              before: originalEditing.credit || 0,
              after: cleaned.credit,
              delta: cleaned.credit - (originalEditing.credit || 0),
            },
            { staffId: session?.staffId, marketId: session?.marketId }
          );
        }
        setCustomers(customers.map((c) => (c.id === cleaned.id ? cleaned : c)));
        toast.success('客戶已更新');
      } else {
        await customerService.createCustomer(cleaned);
        await logAudit(
          'CUSTOMER_CREATED',
          { customerId: cleaned.id, name: cleaned.name },
          { staffId: session?.staffId, marketId: session?.marketId }
        );
        setCustomers([cleaned, ...customers]);
        toast.success('客戶已建立');
      }
      setEditing(null);
      setOriginalEditing(null);
    } catch (err) {
      toast.error(`儲存失敗：${err.message}`);
    }
  }, [editing, originalEditing, canAdjustCredit, session, customers, toast]);

  // ───── 刪除 ─────
  const handleDelete = useCallback(async () => {
    if (!deletingId) return;
    if (!canDelete) {
      toast.error('權限不足');
      return;
    }
    try {
      const target = customers.find((c) => c.id === deletingId);
      await customerService.deleteCustomer(deletingId);
      await logAudit(
        'CUSTOMER_DELETED',
        { customerId: deletingId, snapshot: target },
        { staffId: session?.staffId, marketId: session?.marketId }
      );
      setCustomers(customers.filter((c) => c.id !== deletingId));
      toast.success('客戶已刪除');
      setDeletingId(null);
    } catch (err) {
      toast.error(`刪除失敗：${err.message}`);
    }
  }, [deletingId, canDelete, customers, session, toast]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <RefreshCw className="animate-spin text-brand-600" size={48} />
      </div>
    );
  }

  return (
    <div className="p-6 bg-brand-50 min-h-screen">
      <div className="flex justify-between items-center mb-4">
        <h1 className="text-2xl font-bold text-brand-900">
          客戶管理 (Customers)
        </h1>
        {canEdit && (
          <button
            onClick={() => startEdit(null)}
            className="px-4 py-2 bg-leather-500 text-white rounded flex items-center gap-2"
          >
            <Plus size={16} /> 新增客戶
          </button>
        )}
      </div>

      {/* 搜尋 */}
      <div className="bg-white rounded-lg p-4 mb-4 shadow-sm">
        <div className="relative">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-400"
            size={18}
          />
          <input
            type="text"
            placeholder="搜尋姓名、電話、電郵..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-brand-200 rounded"
          />
        </div>
      </div>

      {/* 列表 */}
      <div className="bg-white rounded-lg shadow-sm overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-brand-100 text-brand-700">
            <tr>
              <th className="p-3 text-left">姓名</th>
              <th className="p-3 text-left">電話</th>
              <th className="p-3 text-left">電郵</th>
              <th className="p-3 text-right">儲值金</th>
              <th className="p-3 text-left">備註</th>
              <th className="p-3 text-center">操作</th>
            </tr>
          </thead>
          <tbody>
            {pagedCustomers.map((c) => (
              <tr key={c.id} className="border-t border-brand-100 hover:bg-brand-50">
                <td className="p-3 font-semibold">
                  <User size={14} className="inline mr-2 text-brand-400" />
                  {c.name}
                </td>
                <td className="p-3 font-mono text-xs">{c.phone || '-'}</td>
                <td className="p-3 text-xs">{c.email || '-'}</td>
                <td className="p-3 text-right font-bold text-leather-600">
                  {formatCurrency(toCents(c.credit || 0))}
                </td>
                <td className="p-3 text-xs text-brand-500 max-w-xs truncate">
                  {c.notes || '-'}
                </td>
                <td className="p-3">
                  {/* 始終顯示，不再 hover-only */}
                  <div className="flex gap-1 justify-center">
                    {canEdit && (
                      <button
                        onClick={() => startEdit(c)}
                        className="p-2 bg-brand-100 hover:bg-brand-200 rounded"
                        title="編輯"
                      >
                        <Edit2 size={14} />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        onClick={() => setDeletingId(c.id)}
                        className="p-2 bg-red-100 hover:bg-red-200 text-red-600 rounded"
                        title="刪除"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* 分頁 */}
        <div className="p-3 border-t border-brand-100 flex justify-between items-center text-sm">
          <span className="text-brand-500">
            共 {filteredCustomers.length} 位客戶
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage(Math.max(0, page - 1))}
              disabled={page === 0}
              className="px-2 py-1 bg-brand-100 rounded disabled:opacity-30"
            >
              <ChevronLeft size={14} />
            </button>
            <span>
              第 {page + 1} / {Math.max(1, totalPages)} 頁
            </span>
            <button
              onClick={() => setPage(Math.min(totalPages - 1, page + 1))}
              disabled={page >= totalPages - 1}
              className="px-2 py-1 bg-brand-100 rounded disabled:opacity-30"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* 編輯 Modal */}
      {editing && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-40">
          <div className="bg-white rounded-xl p-6 max-w-lg w-full">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-xl font-bold">
                {originalEditing ? '編輯客戶' : '新增客戶'}
              </h3>
              <button onClick={() => setEditing(null)}>
                <X />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-brand-500">姓名 *</label>
                <input
                  type="text"
                  maxLength={100}
                  value={editing.name}
                  onChange={(e) =>
                    setEditing({ ...editing, name: e.target.value })
                  }
                  className="w-full p-2 border border-brand-200 rounded"
                  required
                />
              </div>
              <div>
                <label className="text-xs text-brand-500">
                  電話 (8 位香港號碼)
                </label>
                <input
                  type="tel"
                  maxLength={20}
                  value={editing.phone}
                  onChange={(e) =>
                    setEditing({ ...editing, phone: e.target.value })
                  }
                  className="w-full p-2 border border-brand-200 rounded"
                />
              </div>
              <div>
                <label className="text-xs text-brand-500">電郵</label>
                <input
                  type="email"
                  maxLength={100}
                  value={editing.email}
                  onChange={(e) =>
                    setEditing({ ...editing, email: e.target.value })
                  }
                  className="w-full p-2 border border-brand-200 rounded"
                />
              </div>
              <div>
                <label className="text-xs text-brand-500">地址</label>
                <input
                  type="text"
                  maxLength={200}
                  value={editing.address}
                  onChange={(e) =>
                    setEditing({ ...editing, address: e.target.value })
                  }
                  className="w-full p-2 border border-brand-200 rounded"
                />
              </div>
              <div>
                <label className="text-xs text-brand-500">
                  儲值金 {!canAdjustCredit && '(需經理權限調整)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editing.credit}
                  onChange={(e) =>
                    setEditing({ ...editing, credit: parseFloat(e.target.value) || 0 })
                  }
                  className="w-full p-2 border border-brand-200 rounded"
                  disabled={!canAdjustCredit}
                />
              </div>
              <div>
                <label className="text-xs text-brand-500">備註</label>
                <textarea
                  maxLength={500}
                  value={editing.notes}
                  onChange={(e) =>
                    setEditing({ ...editing, notes: e.target.value })
                  }
                  className="w-full p-2 border border-brand-200 rounded h-20"
                />
              </div>
            </div>
            <div className="flex gap-2 mt-6">
              <button
                onClick={handleSave}
                className="flex-1 py-3 bg-leather-500 text-white rounded font-semibold"
              >
                儲存 Save
              </button>
              <button
                onClick={() => setEditing(null)}
                className="flex-1 py-3 bg-brand-100 rounded"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 刪除確認 */}
      <ConfirmDialog
        isOpen={!!deletingId}
        title="刪除客戶"
        message="確定要刪除此客戶嗎？此操作將被記錄。"
        confirmText="刪除"
        cancelText="取消"
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeletingId(null)}
      />
    </div>
  );
}
