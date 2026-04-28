/**
 * 訂單跟進 (Custom Orders)
 *
 * 修復項目：
 * - 角色檢查：只有 manager+ 可以反向狀態
 * - 反向操作前需確認對話框
 * - 修復截止日警告：所有逾期項目都應顯示警告
 * - 陣列邊界檢查
 * - 分頁載入
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Clock, Package, Truck, CheckCircle, Undo2, RefreshCw, AlertTriangle, ChevronLeft, ChevronRight,
} from 'lucide-react';

import { hasPermission, PERMISSIONS } from '../../utils/auth.js';
import { logAudit, ACTION_TYPES } from '../../utils/audit.js';
import { formatCurrency, toCents } from '../../utils/currency.js';

import * as txService from '../../services/transactionService.js';
import { getSessionInfo } from '../../services/authService.js';

import { useToast } from '../common/Toast.jsx';
import ConfirmDialog from '../common/ConfirmDialog.jsx';

const PAGE_SIZE = 30;

const STAGES = [
  { key: 'pending', label: '待處理 Pending', icon: Clock, color: 'bg-yellow-100 text-yellow-700' },
  { key: 'factory', label: '工廠 Factory', icon: Package, color: 'bg-blue-100 text-blue-700' },
  { key: 'ready', label: '完成 Ready', icon: CheckCircle, color: 'bg-green-100 text-green-700' },
  { key: 'dispatched', label: '已發貨 Dispatched', icon: Truck, color: 'bg-brand-100 text-brand-700' },
];

export default function CustomOrders() {
  const toast = useToast();
  const [session, setSession] = useState(null);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [filterStage, setFilterStage] = useState('all');
  const [pendingUndo, setPendingUndo] = useState(null);

  const canReverse = hasPermission(session?.role, PERMISSIONS.EDIT_TRANSACTION);

  // ───── 載入 ─────
  const loadOrders = useCallback(
    async (pageIndex = 0) => {
      setLoading(true);
      try {
        const result = await txService.getCustomOrders({
          limit: PAGE_SIZE,
          offset: pageIndex * PAGE_SIZE,
          stage: filterStage === 'all' ? undefined : filterStage,
        });
        setOrders(result.items);
        setHasMore(result.hasMore);
      } catch (err) {
        toast.error(`載入失敗：${err.message}`);
      } finally {
        setLoading(false);
      }
    },
    [filterStage, toast]
  );

  useEffect(() => {
    (async () => {
      const s = await getSessionInfo();
      setSession(s);
    })();
  }, []);

  useEffect(() => {
    setPage(0);
    loadOrders(0);
  }, [filterStage, loadOrders]);

  // ───── 推進狀態 ─────
  const advanceOrder = useCallback(
    async (orderId, itemIndex, updates) => {
      const order = orders.find((o) => o.id === orderId);
      if (!order) return;

      // 陣列邊界檢查
      if (itemIndex < 0 || itemIndex >= order.items.length) {
        toast.error('無效的訂單項目');
        return;
      }

      const before = { ...order, items: [...order.items] };
      const newItems = [...order.items];
      newItems[itemIndex] = { ...newItems[itemIndex], ...updates };
      const updated = { ...order, items: newItems };

      // 樂觀更新
      setOrders(orders.map((o) => (o.id === orderId ? updated : o)));

      try {
        await txService.updateTransaction(updated);
        await logAudit(
          ACTION_TYPES.TRANSACTION_EDITED,
          {
            transactionId: orderId,
            type: 'custom_order_status',
            itemIndex,
            updates,
          },
          { staffId: session?.staffId, marketId: session?.marketId }
        );
      } catch (err) {
        // 回滾
        setOrders(orders.map((o) => (o.id === orderId ? before : o)));
        toast.error(`更新失敗：${err.message}`);
      }
    },
    [orders, session, toast]
  );

  // ───── 反向 (需要確認) ─────
  const handleUndo = useCallback(async () => {
    if (!pendingUndo) return;
    if (!canReverse) {
      toast.error('權限不足 — 反向操作需要經理權限');
      return;
    }
    await advanceOrder(pendingUndo.orderId, pendingUndo.itemIndex, pendingUndo.updates);
    setPendingUndo(null);
  }, [pendingUndo, canReverse, advanceOrder, toast]);

  // ───── 截止日警告 (修復: 所有逾期都顯示) ─────
  const isOverdueOrUrgent = useCallback((deadline) => {
    if (!deadline) return false;
    const days = Math.ceil((new Date(deadline).getTime() - Date.now()) / 86400000);
    // 修復：所有逾期 (days < 0) 與 即將到期 (days <= 3) 都顯示
    return days <= 3;
  }, []);

  const isOverdue = useCallback((deadline) => {
    if (!deadline) return false;
    return new Date(deadline).getTime() < Date.now();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <RefreshCw className="animate-spin text-brand-600" size={48} />
      </div>
    );
  }

  return (
    <div className="p-6 bg-brand-50 min-h-screen">
      <h1 className="text-2xl font-bold text-brand-900 mb-4">
        訂單跟進 (Custom Orders)
      </h1>

      {/* 階段篩選 */}
      <div className="flex gap-2 mb-4">
        <button
          onClick={() => setFilterStage('all')}
          className={`px-4 py-2 rounded ${
            filterStage === 'all'
              ? 'bg-leather-500 text-white'
              : 'bg-white text-brand-700'
          }`}
        >
          全部
        </button>
        {STAGES.map((stage) => (
          <button
            key={stage.key}
            onClick={() => setFilterStage(stage.key)}
            className={`px-4 py-2 rounded ${
              filterStage === stage.key
                ? 'bg-leather-500 text-white'
                : 'bg-white text-brand-700'
            }`}
          >
            {stage.label}
          </button>
        ))}
      </div>

      {/* 訂單列表 */}
      <div className="space-y-3">
        {orders.map((order) => (
          <div
            key={order.id}
            className="bg-white rounded-lg p-4 shadow-sm border border-brand-100"
          >
            <div className="flex justify-between items-start mb-3">
              <div>
                <div className="font-mono text-sm text-brand-500">{order.id}</div>
                <div className="font-semibold">
                  {order.customerName || '無客戶'}
                  {order.customerPhone && (
                    <span className="text-xs text-brand-500 ml-2">
                      ({order.customerPhone})
                    </span>
                  )}
                </div>
              </div>
              <div className="text-right">
                <div className="font-bold text-leather-600">
                  {formatCurrency(order.totalCents || toCents(order.totalAmount || 0))}
                </div>
                <div className="text-xs text-brand-500">
                  {new Date(order.timestamp).toLocaleDateString('zh-HK')}
                </div>
              </div>
            </div>

            {/* 項目 */}
            <div className="space-y-2">
              {order.items.map((item, idx) => {
                const overdue = isOverdue(item.deadline);
                const urgent = isOverdueOrUrgent(item.deadline);
                return (
                  <div
                    key={idx}
                    className={`p-3 rounded border ${
                      overdue
                        ? 'border-red-300 bg-red-50'
                        : urgent
                        ? 'border-orange-300 bg-orange-50'
                        : 'border-brand-100 bg-brand-50'
                    }`}
                  >
                    <div className="flex justify-between items-start mb-2">
                      <div className="flex-1">
                        <div className="font-semibold flex items-center gap-2">
                          {urgent && (
                            <AlertTriangle
                              size={14}
                              className={overdue ? 'text-red-600' : 'text-orange-600'}
                            />
                          )}
                          {item.name}
                          {item.setOption && (
                            <span className="text-xs text-brand-500">
                              ({item.setOption})
                            </span>
                          )}
                        </div>
                        {item.deadline && (
                          <div
                            className={`text-xs ${
                              overdue ? 'text-red-600 font-bold' : 'text-brand-500'
                            }`}
                          >
                            截止：{new Date(item.deadline).toLocaleDateString('zh-HK')}
                            {overdue && ' (已逾期)'}
                          </div>
                        )}
                      </div>
                      <div className="flex gap-1 flex-wrap">
                        {/* 階段切換按鈕 */}
                        {!item.trackSentToFactory && (
                          <button
                            onClick={() => advanceOrder(order.id, idx, { trackSentToFactory: true })}
                            className="px-2 py-1 bg-blue-500 text-white text-xs rounded"
                          >
                            送往工廠 →
                          </button>
                        )}
                        {item.trackSentToFactory && !item.trackReady && (
                          <>
                            <button
                              onClick={() => advanceOrder(order.id, idx, { trackReady: true })}
                              className="px-2 py-1 bg-green-500 text-white text-xs rounded"
                            >
                              完成 →
                            </button>
                            {canReverse && (
                              <button
                                onClick={() =>
                                  setPendingUndo({
                                    orderId: order.id,
                                    itemIndex: idx,
                                    updates: { trackSentToFactory: false },
                                    label: '送往工廠',
                                  })
                                }
                                className="p-1 bg-brand-100 rounded"
                                title="反向"
                              >
                                <Undo2 size={12} />
                              </button>
                            )}
                          </>
                        )}
                        {item.trackReady && !item.trackDispatched && (
                          <>
                            <button
                              onClick={() => advanceOrder(order.id, idx, { trackDispatched: true })}
                              className="px-2 py-1 bg-leather-500 text-white text-xs rounded"
                            >
                              發貨 →
                            </button>
                            {canReverse && (
                              <button
                                onClick={() =>
                                  setPendingUndo({
                                    orderId: order.id,
                                    itemIndex: idx,
                                    updates: { trackReady: false },
                                    label: '完成',
                                  })
                                }
                                className="p-1 bg-brand-100 rounded"
                                title="反向"
                              >
                                <Undo2 size={12} />
                              </button>
                            )}
                          </>
                        )}
                        {item.trackDispatched && canReverse && (
                          <button
                            onClick={() =>
                              setPendingUndo({
                                orderId: order.id,
                                itemIndex: idx,
                                updates: { trackDispatched: false },
                                label: '已發貨',
                              })
                            }
                            className="p-1 bg-brand-100 rounded"
                            title="反向發貨"
                          >
                            <Undo2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* 分頁 */}
      <div className="mt-4 flex justify-between items-center">
        <button
          onClick={() => {
            const next = Math.max(0, page - 1);
            setPage(next);
            loadOrders(next);
          }}
          disabled={page === 0}
          className="px-3 py-2 bg-white rounded disabled:opacity-30 flex items-center gap-1"
        >
          <ChevronLeft size={14} /> 上一頁
        </button>
        <span className="text-sm text-brand-500">第 {page + 1} 頁</span>
        <button
          onClick={() => {
            const next = page + 1;
            setPage(next);
            loadOrders(next);
          }}
          disabled={!hasMore}
          className="px-3 py-2 bg-white rounded disabled:opacity-30 flex items-center gap-1"
        >
          下一頁 <ChevronRight size={14} />
        </button>
      </div>

      {/* 反向確認 */}
      <ConfirmDialog
        isOpen={!!pendingUndo}
        title="反向操作 Reverse Status"
        message={`確定要反向「${pendingUndo?.label}」狀態嗎？此操作會被記錄。`}
        confirmText="確認反向"
        cancelText="取消"
        variant="warning"
        onConfirm={handleUndo}
        onCancel={() => setPendingUndo(null)}
      />
    </div>
  );
}
