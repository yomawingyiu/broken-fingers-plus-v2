/**
 * 交易記錄畫面 (Transaction History)
 *
 * 修復項目：
 * - C2: 移除硬編碼密碼 "0517"，改用角色權限檢查
 * - C4: 所有金額顯示使用 formatCurrency (整數分)
 * - H3: 折扣計算每次重新從零計算，不使用過期的中間值
 * - H6: CSV 下載與 Drive 上傳使用相同篩選函式
 * - H7: 所有編輯/刪除操作寫入稽核記錄
 * - H8: 加入作廢與退款按鈕
 * - H2: Firestore 查詢層分頁，不再一次載入全部
 * - M14: 使用 Map<id, name> O(1) 查詢市集/員工，不用 Array.find
 * - 移除所有 alert()，改用 Toast
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search, Calendar, Download, Upload, Edit2, Trash2, X,
  RefreshCw, FileText, ChevronLeft, ChevronRight, AlertTriangle, RotateCcw,
} from 'lucide-react';

import { toCents, toDollars, formatCurrency, calculateTotal } from '../../utils/currency.js';
import { hasPermission, PERMISSIONS } from '../../utils/auth.js';
import { logAudit, ACTION_TYPES } from '../../utils/audit.js';
import { exportTransactionsCsv } from '../../utils/csv.js';

import * as txService from '../../services/transactionService.js';
import * as productService from '../../services/productService.js';
import { generateReceiptPDF } from '../../services/reportService.js';
import { getSessionInfo } from '../../services/authService.js';

import { useToast } from '../common/Toast.jsx';
import ConfirmDialog from '../common/ConfirmDialog.jsx';

const PAGE_SIZE = 20;

export default function Transactions() {
  const toast = useToast();
  const [session, setSession] = useState(null);

  // ───── 資料 ─────
  const [transactions, setTransactions] = useState([]);
  const [markets, setMarkets] = useState([]);
  const [staff, setStaff] = useState([]);
  const [customers, setCustomers] = useState([]);

  // 篩選
  const [filters, setFilters] = useState({
    startDate: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    marketId: '',
    staffId: '',
    paymentMethod: '',
    searchQuery: '',
  });

  // 分頁
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [cursors, setCursors] = useState([null]);

  // UI
  const [loading, setLoading] = useState(true);
  const [editingTx, setEditingTx] = useState(null);
  const [voidingTx, setVoidingTx] = useState(null);
  const [refundingTx, setRefundingTx] = useState(null);
  const [deletingTx, setDeletingTx] = useState(null);
  const [voidReason, setVoidReason] = useState('');

  // ───── 權限旗標 ─────
  const canEdit = hasPermission(session?.role, PERMISSIONS.EDIT_TRANSACTION);
  const canDelete = hasPermission(session?.role, PERMISSIONS.DELETE_TRANSACTION);
  const canVoid = hasPermission(session?.role, PERMISSIONS.VOID_TRANSACTION);
  const canRefund = hasPermission(session?.role, PERMISSIONS.VOID_TRANSACTION);

  // ───── 載入查找表 (一次) ─────
  useEffect(() => {
    (async () => {
      try {
        const [s, m, st, c] = await Promise.all([
          getSessionInfo(),
          productService.getMarkets(),
          productService.getStaff(),
          productService.getCustomers ? productService.getCustomers() : Promise.resolve([]),
        ]);
        setSession(s);
        setMarkets(m);
        setStaff(st);
        setCustomers(c);
      } catch (err) {
        toast.error(`載入失敗：${err.message}`);
      }
    })();
  }, [toast]);

  // ───── 載入交易 (Firestore 查詢層分頁) ─────
  const loadTransactions = useCallback(
    async (pageIndex = 0) => {
      setLoading(true);
      try {
        const result = await txService.getTransactions({
          startDate: filters.startDate,
          endDate: filters.endDate,
          marketId: filters.marketId || undefined,
          staffId: filters.staffId || undefined,
          paymentMethod: filters.paymentMethod || undefined,
          limit: PAGE_SIZE,
          cursor: cursors[pageIndex] || null,
        });
        setTransactions(result.items);
        setHasMore(result.hasMore);
        if (result.nextCursor && pageIndex >= cursors.length - 1) {
          setCursors((prev) => [...prev, result.nextCursor]);
        }
      } catch (err) {
        toast.error(`載入交易失敗：${err.message}`);
      } finally {
        setLoading(false);
      }
    },
    [filters, cursors, toast]
  );

  useEffect(() => {
    setPage(0);
    setCursors([null]);
    loadTransactions(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.startDate, filters.endDate, filters.marketId, filters.staffId, filters.paymentMethod]);

  // ───── O(1) 查找表 (修復 N+1 問題) ─────
  const marketMap = useMemo(() => {
    const map = new Map();
    markets.forEach((m) => map.set(m.id, m.name));
    return map;
  }, [markets]);

  const staffMap = useMemo(() => {
    const map = new Map();
    staff.forEach((s) => map.set(s.id, s.name));
    return map;
  }, [staff]);

  const customerMap = useMemo(() => {
    const map = new Map();
    customers.forEach((c) => map.set(c.id, c.name));
    return map;
  }, [customers]);

  const lookupMarket = useCallback((id) => marketMap.get(id) || '-', [marketMap]);
  const lookupStaff = useCallback((id) => staffMap.get(id) || '-', [staffMap]);
  const lookupCustomer = useCallback((id) => customerMap.get(id) || '-', [customerMap]);

  // ───── 客戶端搜尋 (僅在當前頁) ─────
  const filteredTransactions = useMemo(() => {
    if (!filters.searchQuery) return transactions;
    const q = filters.searchQuery.toLowerCase();
    return transactions.filter(
      (tx) =>
        tx.id?.toLowerCase().includes(q) ||
        lookupCustomer(tx.customerId)?.toLowerCase().includes(q)
    );
  }, [transactions, filters.searchQuery, lookupCustomer]);

  // ───── 收益總結 ─────
  const summary = useMemo(() => {
    const totalCents = filteredTransactions.reduce(
      (sum, tx) => sum + (tx.totalCents || toCents(tx.totalAmount || 0)),
      0
    );
    const orderValueCents = filteredTransactions.reduce(
      (sum, tx) =>
        sum + ((tx.totalCents || 0) + (tx.outstandingCents || 0)),
      0
    );
    return {
      count: filteredTransactions.length,
      totalCents,
      orderValueCents,
    };
  }, [filteredTransactions]);

  // ───── 編輯交易 (H3 修復: 重新計算) ─────
  const handleSaveEdit = useCallback(async () => {
    if (!editingTx) return;

    // 從零重新計算 (修復 H3: 折扣計算使用過期未付餘額)
    const subtotalCents = editingTx.items.reduce(
      (s, i) => s + toCents(i.price) * i.quantity,
      0
    );
    const discountCents = toCents(editingTx.discountAmount || 0);
    const creditCents = toCents(editingTx.usedCredit || 0);
    const depositCents = editingTx.items.reduce(
      (s, i) => s + toCents(i.deposit || 0) * i.quantity,
      0
    );
    const result = calculateTotal({
      subtotalCents,
      discountCents,
      creditCents,
      depositCents,
    });

    const before = transactions.find((t) => t.id === editingTx.id);
    const updated = {
      ...editingTx,
      subtotalCents,
      discountCents,
      totalCents: result.totalCents,
      outstandingCents: result.outstandingCents,
      // 維持向後相容的浮點欄位
      totalAmount: toDollars(result.totalCents),
      outstandingBalance: toDollars(result.outstandingCents),
    };

    try {
      await txService.editTransaction(updated.id, updated, session?.staffId);
      await logAudit(
        ACTION_TYPES.TRANSACTION_EDITED,
        { transactionId: updated.id, before, after: updated },
        { staffId: session?.staffId, marketId: session?.marketId }
      );
      setTransactions((prev) =>
        prev.map((t) => (t.id === updated.id ? updated : t))
      );
      toast.success('已儲存 (Saved)');
      setEditingTx(null);
    } catch (err) {
      toast.error(`儲存失敗：${err.message}`);
    }
  }, [editingTx, transactions, session, toast]);

  // ───── 作廢交易 (新功能) ─────
  const handleVoid = useCallback(async () => {
    if (!voidingTx || !voidReason.trim()) {
      toast.error('請輸入作廢原因');
      return;
    }
    try {
      await txService.voidTransaction(voidingTx.id, voidReason, session?.staffId);
      await logAudit(
        ACTION_TYPES.TRANSACTION_VOIDED,
        { transactionId: voidingTx.id, reason: voidReason },
        { staffId: session?.staffId, marketId: session?.marketId }
      );
      toast.success(`交易已作廢，庫存已回補 (Voided)`);
      setVoidingTx(null);
      setVoidReason('');
      loadTransactions(page);
    } catch (err) {
      toast.error(`作廢失敗：${err.message}`);
    }
  }, [voidingTx, voidReason, session, page, loadTransactions, toast]);

  // ───── 退款 ─────
  const handleRefund = useCallback(async () => {
    if (!refundingTx) return;
    try {
      await txService.refundTransaction(
        refundingTx.id,
        refundingTx.items,
        '客戶退貨',
        session?.staffId
      );
      await logAudit(
        ACTION_TYPES.TRANSACTION_VOIDED,
        { transactionId: refundingTx.id, type: 'refund' },
        { staffId: session?.staffId, marketId: session?.marketId }
      );
      toast.success('退款已處理 (Refunded)');
      setRefundingTx(null);
      loadTransactions(page);
    } catch (err) {
      toast.error(`退款失敗：${err.message}`);
    }
  }, [refundingTx, session, page, loadTransactions, toast]);

  // ───── 刪除 (角色檢查取代密碼) ─────
  const handleDelete = useCallback(async () => {
    if (!deletingTx) return;
    if (!canDelete) {
      toast.error('權限不足 — 需要經理權限 (Manager required)');
      return;
    }
    try {
      await txService.deleteTransaction(deletingTx.id, session?.staffId);
      await logAudit(
        ACTION_TYPES.TRANSACTION_DELETED,
        { transactionId: deletingTx.id, snapshot: deletingTx },
        { staffId: session?.staffId, marketId: session?.marketId }
      );
      toast.success('已刪除');
      setDeletingTx(null);
      loadTransactions(page);
    } catch (err) {
      toast.error(`刪除失敗：${err.message}`);
    }
  }, [deletingTx, canDelete, session, page, loadTransactions, toast]);

  // ───── 共用篩選函式 (修復 H6: 上傳/下載一致) ─────
  const buildExportFilters = useCallback(
    () => ({
      startDate: filters.startDate,
      endDate: filters.endDate,
      marketId: filters.marketId || null,
      staffId: filters.staffId || null,
    }),
    [filters]
  );

  // ───── CSV 下載 ─────
  const handleDownloadCsv = useCallback(async () => {
    try {
      const all = await txService.getTransactions({
        ...buildExportFilters(),
        limit: 10000,
      });
      const csv = exportTransactionsCsv(all.items, {
        marketLookup: lookupMarket,
        staffLookup: lookupStaff,
        customerLookup: lookupCustomer,
      });
      const blob = new Blob(['\ufeff' + csv], {
        type: 'text/csv;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `transactions_${filters.startDate}_${filters.endDate}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('CSV 已下載');
    } catch (err) {
      toast.error(`下載失敗：${err.message}`);
    }
  }, [buildExportFilters, filters, lookupMarket, lookupStaff, lookupCustomer, toast]);

  // ───── 上傳至 Drive (使用相同篩選) ─────
  const handleUploadDrive = useCallback(async () => {
    try {
      const all = await txService.getTransactions({
        ...buildExportFilters(),
        limit: 10000,
      });
      const csv = exportTransactionsCsv(all.items, {
        marketLookup: lookupMarket,
        staffLookup: lookupStaff,
        customerLookup: lookupCustomer,
      });
      await txService.uploadReportToDrive(csv, {
        startDate: filters.startDate,
        endDate: filters.endDate,
      });
      toast.success('已上傳至 Google Drive');
    } catch (err) {
      toast.error(`上傳失敗：${err.message}`);
    }
  }, [buildExportFilters, filters, lookupMarket, lookupStaff, lookupCustomer, toast]);

  // ───── 列印收據 ─────
  const handlePrintReceipt = useCallback(
    async (tx) => {
      try {
        await generateReceiptPDF(tx, {
          marketName: lookupMarket(tx.marketId),
          staffName: lookupStaff(tx.staffId),
          customerName: lookupCustomer(tx.customerId),
        });
      } catch (err) {
        toast.error(`列印失敗：${err.message}`);
      }
    },
    [lookupMarket, lookupStaff, lookupCustomer, toast]
  );

  return (
    <div className="p-6 bg-brand-50 min-h-screen">
      <h1 className="text-2xl font-bold text-brand-900 mb-4">
        交易記錄 (Transaction History)
      </h1>

      {/* 篩選列 */}
      <div className="bg-white rounded-lg p-4 mb-4 shadow-sm">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          <div>
            <label className="text-xs text-brand-500">開始日期 From</label>
            <input
              type="date"
              value={filters.startDate}
              onChange={(e) =>
                setFilters({ ...filters, startDate: e.target.value })
              }
              className="w-full p-2 border border-brand-200 rounded text-sm"
            />
          </div>
          <div>
            <label className="text-xs text-brand-500">結束日期 To</label>
            <input
              type="date"
              value={filters.endDate}
              onChange={(e) =>
                setFilters({ ...filters, endDate: e.target.value })
              }
              className="w-full p-2 border border-brand-200 rounded text-sm"
            />
          </div>
          <div>
            <label className="text-xs text-brand-500">市集 Market</label>
            <select
              value={filters.marketId}
              onChange={(e) =>
                setFilters({ ...filters, marketId: e.target.value })
              }
              className="w-full p-2 border border-brand-200 rounded text-sm"
            >
              <option value="">全部</option>
              {markets.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs text-brand-500">員工 Staff</label>
            <select
              value={filters.staffId}
              onChange={(e) =>
                setFilters({ ...filters, staffId: e.target.value })
              }
              className="w-full p-2 border border-brand-200 rounded text-sm"
            >
              <option value="">全部</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs text-brand-500">付款方式</label>
            <input
              type="text"
              value={filters.paymentMethod}
              onChange={(e) =>
                setFilters({ ...filters, paymentMethod: e.target.value })
              }
              className="w-full p-2 border border-brand-200 rounded text-sm"
              placeholder="現金 / 信用卡"
            />
          </div>
          <div>
            <label className="text-xs text-brand-500">搜尋 Search</label>
            <input
              type="text"
              value={filters.searchQuery}
              onChange={(e) =>
                setFilters({ ...filters, searchQuery: e.target.value })
              }
              className="w-full p-2 border border-brand-200 rounded text-sm"
              placeholder="編號或客戶"
            />
          </div>
        </div>

        <div className="flex gap-2 mt-4">
          <button
            onClick={handleDownloadCsv}
            className="px-4 py-2 bg-brand-600 text-white rounded text-sm flex items-center gap-2"
          >
            <Download size={14} /> CSV 下載
          </button>
          <button
            onClick={handleUploadDrive}
            className="px-4 py-2 bg-brand-600 text-white rounded text-sm flex items-center gap-2"
          >
            <Upload size={14} /> 上傳 Drive
          </button>
          <div className="ml-auto text-sm text-brand-700">
            共 {summary.count} 筆 · 收入 {formatCurrency(summary.totalCents)} ·
            訂單金額 {formatCurrency(summary.orderValueCents)}
          </div>
        </div>
      </div>

      {/* 交易列表 */}
      <div className="bg-white rounded-lg shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 text-center">
            <RefreshCw className="animate-spin mx-auto text-brand-400" size={32} />
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-brand-100 text-brand-700">
              <tr>
                <th className="p-3 text-left">交易編號</th>
                <th className="p-3 text-left">日期</th>
                <th className="p-3 text-left">市集</th>
                <th className="p-3 text-left">員工</th>
                <th className="p-3 text-left">客戶</th>
                <th className="p-3 text-right">金額</th>
                <th className="p-3 text-left">付款</th>
                <th className="p-3 text-left">狀態</th>
                <th className="p-3 text-center">操作</th>
              </tr>
            </thead>
            <tbody>
              {filteredTransactions.map((tx) => {
                const totalCents = tx.totalCents || toCents(tx.totalAmount || 0);
                const isVoided = tx.status === 'voided';
                return (
                  <tr
                    key={tx.id}
                    className={`border-t border-brand-100 hover:bg-brand-50 ${
                      isVoided ? 'opacity-50 line-through' : ''
                    }`}
                  >
                    <td className="p-3 font-mono">{tx.id}</td>
                    <td className="p-3">
                      {new Date(tx.timestamp).toLocaleString('zh-HK')}
                    </td>
                    <td className="p-3">{lookupMarket(tx.marketId)}</td>
                    <td className="p-3">{lookupStaff(tx.staffId)}</td>
                    <td className="p-3">{lookupCustomer(tx.customerId)}</td>
                    <td className="p-3 text-right font-bold text-leather-600">
                      {formatCurrency(totalCents)}
                    </td>
                    <td className="p-3">{tx.paymentMethod}</td>
                    <td className="p-3">
                      {isVoided ? (
                        <span className="text-red-600 text-xs">已作廢</span>
                      ) : (
                        <span className="text-green-600 text-xs">完成</span>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex gap-1 justify-center">
                        <button
                          onClick={() => handlePrintReceipt(tx)}
                          className="p-1 hover:bg-brand-100 rounded"
                          title="收據 Receipt"
                        >
                          <FileText size={14} />
                        </button>
                        {canEdit && !isVoided && (
                          <button
                            onClick={() => setEditingTx({ ...tx })}
                            className="p-1 hover:bg-brand-100 rounded"
                            title="編輯 Edit"
                          >
                            <Edit2 size={14} />
                          </button>
                        )}
                        {canVoid && !isVoided && (
                          <button
                            onClick={() => setVoidingTx(tx)}
                            className="p-1 hover:bg-orange-100 text-orange-600 rounded"
                            title="作廢 Void"
                          >
                            <RotateCcw size={14} />
                          </button>
                        )}
                        {canRefund && !isVoided && (
                          <button
                            onClick={() => setRefundingTx(tx)}
                            className="p-1 hover:bg-blue-100 text-blue-600 rounded"
                            title="退款 Refund"
                          >
                            <AlertTriangle size={14} />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            onClick={() => setDeletingTx(tx)}
                            className="p-1 hover:bg-red-100 text-red-600 rounded"
                            title="刪除 Delete"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {/* 分頁 */}
        <div className="p-3 border-t border-brand-100 flex justify-between items-center">
          <button
            onClick={() => {
              const next = Math.max(0, page - 1);
              setPage(next);
              loadTransactions(next);
            }}
            disabled={page === 0}
            className="px-3 py-1 bg-brand-100 rounded disabled:opacity-30 flex items-center gap-1"
          >
            <ChevronLeft size={14} /> 上一頁
          </button>
          <span className="text-sm text-brand-500">第 {page + 1} 頁</span>
          <button
            onClick={() => {
              const next = page + 1;
              setPage(next);
              loadTransactions(next);
            }}
            disabled={!hasMore}
            className="px-3 py-1 bg-brand-100 rounded disabled:opacity-30 flex items-center gap-1"
          >
            下一頁 <ChevronRight size={14} />
          </button>
        </div>
      </div>

      {/* 作廢確認 Modal */}
      <ConfirmDialog
        isOpen={!!voidingTx}
        title="作廢交易 Void Transaction"
        message={
          <div>
            <p className="mb-3 text-sm text-brand-700">
              此操作將回補庫存與儲值金，並標記為已作廢。
            </p>
            <input
              type="text"
              placeholder="作廢原因 Reason"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              className="w-full p-3 border border-brand-200 rounded"
              autoFocus
            />
          </div>
        }
        confirmText="確認作廢"
        cancelText="取消"
        variant="warning"
        onConfirm={handleVoid}
        onCancel={() => {
          setVoidingTx(null);
          setVoidReason('');
        }}
      />

      {/* 退款確認 */}
      <ConfirmDialog
        isOpen={!!refundingTx}
        title="退款 Refund"
        message={`確定要退款 ${refundingTx ? formatCurrency(refundingTx.totalCents || toCents(refundingTx.totalAmount || 0)) : ''} 嗎？庫存將被回補。`}
        confirmText="確認退款"
        cancelText="取消"
        variant="warning"
        onConfirm={handleRefund}
        onCancel={() => setRefundingTx(null)}
      />

      {/* 刪除確認 */}
      <ConfirmDialog
        isOpen={!!deletingTx}
        title="刪除交易 Delete Transaction"
        message="此操作無法復原，且會記錄於稽核日誌。確定要刪除嗎？"
        confirmText="確認刪除"
        cancelText="取消"
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeletingTx(null)}
      />

      {/* 編輯 Modal (簡化) */}
      {editingTx && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-40">
          <div className="bg-white rounded-xl p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-xl font-bold">編輯交易 {editingTx.id}</h3>
              <button onClick={() => setEditingTx(null)}>
                <X />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-sm text-brand-500">折扣金額</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingTx.discountAmount || 0}
                  onChange={(e) =>
                    setEditingTx({
                      ...editingTx,
                      discountAmount: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="w-full p-2 border border-brand-200 rounded"
                />
              </div>
              <div className="text-sm text-brand-500">
                變更後總額將自動重新計算（修復 H3）
              </div>
            </div>
            <div className="flex gap-2 mt-6">
              <button
                onClick={handleSaveEdit}
                className="flex-1 py-3 bg-leather-500 text-white rounded font-semibold"
              >
                儲存 Save
              </button>
              <button
                onClick={() => setEditingTx(null)}
                className="flex-1 py-3 bg-brand-100 text-brand-700 rounded"
              >
                取消 Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
