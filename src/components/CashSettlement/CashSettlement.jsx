/**
 * 日結管理 (Cash Settlement) — 手動時段版本
 *
 * 變更：
 * - 移除班次 (Shift) 概念與 shiftService 依賴
 * - 改由使用者手動選擇起訖時間 + 市集 + 開班現金，產生即時結算
 * - 結算結果可選擇匯出報表 / 寫入稽核日誌
 *
 * 修復項目：
 * - C2: 移除硬編碼密碼 "0517"，改用角色權限
 * - H1: 篩選交易時必須有起訖時間上下限
 * - 修復現金對帳公式 (考慮退款/作廢)
 * - 移除所有 alert()
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { FileText, RefreshCw, Calculator } from 'lucide-react';

import { toCents, formatCurrency } from '../../utils/currency.js';
import { hasPermission, PERMISSIONS } from '../../utils/auth.js';
import { logAudit, ACTION_TYPES } from '../../utils/audit.js';

import * as txService from '../../services/transactionService.js';
import * as productService from '../../services/productService.js';
import { generateSettlementReportPDF } from '../../services/reportService.js';
import { getSessionInfo } from '../../services/authService.js';

import { useToast } from '../common/Toast.jsx';

// 預設：今日 00:00 ~ 23:59
const todayStart = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};
const todayEnd = () => {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
};
const toLocalInput = (d) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export default function CashSettlement() {
  const toast = useToast();
  const [session, setSession] = useState(null);
  const [markets, setMarkets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [calculating, setCalculating] = useState(false);
  const [tx, setTx] = useState([]);

  // 表單狀態
  const [marketId, setMarketId] = useState('');
  const [startTime, setStartTime] = useState(toLocalInput(todayStart()));
  const [endTime, setEndTime] = useState(toLocalInput(todayEnd()));
  const [openingAmount, setOpeningAmount] = useState('');
  const [actualClosing, setActualClosing] = useState('');

  const canExport = hasPermission(session?.role, PERMISSIONS.MANAGE_SETTINGS);

  useEffect(() => {
    (async () => {
      try {
        const [s, m] = await Promise.all([
          getSessionInfo(),
          productService.getMarkets(),
        ]);
        setSession(s);
        setMarkets(m);
      } catch (err) {
        toast.error(`載入失敗：${err.message}`);
      } finally {
        setLoading(false);
      }
    })();
  }, [toast]);

  // ───── 計算結算 ─────
  const handleCalculate = useCallback(async () => {
    if (!marketId) {
      toast.error('請選擇市集');
      return;
    }
    const startMs = new Date(startTime).getTime();
    const endMs = new Date(endTime).getTime();
    if (!isFinite(startMs) || !isFinite(endMs) || endMs <= startMs) {
      toast.error('請輸入有效的起訖時間（結束需晚於開始）');
      return;
    }

    setCalculating(true);
    try {
      const result = await txService.getTransactions({
        marketId,
        startTimeMs: startMs,
        endTimeMs: endMs,
        limit: 5000,
      });
      setTx(result.items || []);
    } catch (err) {
      toast.error(`查詢失敗：${err.message}`);
    } finally {
      setCalculating(false);
    }
  }, [marketId, startTime, endTime, toast]);

  // ───── 結算金額 (修復對帳公式) ─────
  const summary = useMemo(() => {
    const valid = tx.filter((t) => t.status !== 'voided');

    const cashSalesCents = valid
      .filter((t) => t.type !== 'refund' && (t.paymentMethod === '現金' || t.paymentMethod === 'CASH'))
      .reduce((sum, t) => sum + (t.totalCents || toCents(t.totalAmount || 0)), 0);

    const cashRefundCents = valid
      .filter((t) => t.type === 'refund' && (t.paymentMethod === '現金' || t.paymentMethod === 'CASH'))
      .reduce((sum, t) => sum + Math.abs(t.totalCents || toCents(t.totalAmount || 0)), 0);

    const electronicSalesCents = valid
      .filter((t) => t.type !== 'refund' && t.paymentMethod !== '現金' && t.paymentMethod !== 'CASH')
      .reduce((sum, t) => sum + (t.totalCents || toCents(t.totalAmount || 0)), 0);

    const electronicRefundCents = valid
      .filter((t) => t.type === 'refund' && t.paymentMethod !== '現金' && t.paymentMethod !== 'CASH')
      .reduce((sum, t) => sum + Math.abs(t.totalCents || toCents(t.totalAmount || 0)), 0);

    const openingCents = toCents(parseFloat(openingAmount) || 0);
    const expectedClosingCents = openingCents + cashSalesCents - cashRefundCents;

    const actualCents =
      actualClosing === '' ? null : toCents(parseFloat(actualClosing) || 0);
    const differenceCents =
      actualCents == null ? null : actualCents - expectedClosingCents;

    return {
      transactionCount: valid.length,
      cashSalesCents,
      cashRefundCents,
      electronicSalesCents,
      electronicRefundCents,
      openingCents,
      expectedClosingCents,
      actualCents,
      differenceCents,
    };
  }, [tx, openingAmount, actualClosing]);

  // ───── 匯出結算報表 ─────
  const handleExport = useCallback(async () => {
    if (!canExport) {
      toast.error('權限不足');
      return;
    }
    if (!tx.length) {
      toast.error('請先計算結算');
      return;
    }
    try {
      const market = markets.find((m) => m.id === marketId);
      await generateSettlementReportPDF({
        marketName: market?.name || marketId,
        startTime,
        endTime,
        summary,
        transactions: tx,
      });
      await logAudit(
        ACTION_TYPES.SETTLEMENT_GENERATED,
        {
          marketId,
          startTime,
          endTime,
          expectedClosingCents: summary.expectedClosingCents,
          actualClosingCents: summary.actualCents,
          differenceCents: summary.differenceCents,
          transactionCount: summary.transactionCount,
        },
        { staffId: session?.staffId, marketId }
      );
      toast.success('結算報表已匯出');
    } catch (err) {
      toast.error(`匯出失敗：${err.message}`);
    }
  }, [canExport, tx, markets, marketId, startTime, endTime, summary, session, toast]);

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
        日結管理 (Cash Settlement)
      </h1>

      {/* 結算條件 */}
      <div className="bg-white rounded-lg p-4 mb-4 shadow-sm">
        <h2 className="font-bold mb-3 flex items-center gap-2">
          <Calculator size={18} /> 選擇結算時段
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <select
            value={marketId}
            onChange={(e) => setMarketId(e.target.value)}
            className="p-2 border border-brand-200 rounded"
          >
            <option value="">選擇市集</option>
            {markets.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <input
            type="datetime-local"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            className="p-2 border border-brand-200 rounded"
          />
          <input
            type="datetime-local"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            className="p-2 border border-brand-200 rounded"
          />
          <input
            type="number"
            step="0.01"
            min="0"
            placeholder="開班現金 Opening"
            value={openingAmount}
            onChange={(e) => setOpeningAmount(e.target.value)}
            className="p-2 border border-brand-200 rounded"
          />
          <button
            onClick={handleCalculate}
            disabled={calculating}
            className="bg-leather-500 text-white py-2 rounded font-semibold disabled:opacity-50"
          >
            {calculating ? '計算中…' : '計算結算'}
          </button>
        </div>
      </div>

      {/* 結算摘要 */}
      {tx.length > 0 && (
        <div className="bg-white rounded-lg p-4 mb-4 shadow-sm">
          <h2 className="font-bold mb-3">結算摘要 ({summary.transactionCount} 筆交易)</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
            <div>
              <div className="text-brand-500">開班現金</div>
              <div className="text-lg font-bold">{formatCurrency(summary.openingCents)}</div>
            </div>
            <div>
              <div className="text-brand-500">現金銷售</div>
              <div className="text-lg font-bold text-green-700">
                +{formatCurrency(summary.cashSalesCents)}
              </div>
            </div>
            <div>
              <div className="text-brand-500">現金退款</div>
              <div className="text-lg font-bold text-red-600">
                -{formatCurrency(summary.cashRefundCents)}
              </div>
            </div>
            <div>
              <div className="text-brand-500">電子銷售</div>
              <div className="text-lg font-bold">
                {formatCurrency(summary.electronicSalesCents - summary.electronicRefundCents)}
              </div>
            </div>
            <div className="col-span-2 md:col-span-1 border-t pt-2">
              <div className="text-brand-500">應有現金</div>
              <div className="text-xl font-bold text-leather-600">
                {formatCurrency(summary.expectedClosingCents)}
              </div>
            </div>
            <div className="col-span-2 md:col-span-2 border-t pt-2">
              <div className="text-brand-500 mb-1">實際點算現金</div>
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder="輸入實際金額"
                value={actualClosing}
                onChange={(e) => setActualClosing(e.target.value)}
                className="w-full p-2 border border-brand-200 rounded"
              />
            </div>
            <div className="col-span-2 md:col-span-1 border-t pt-2">
              <div className="text-brand-500">差額</div>
              <div
                className={`text-xl font-bold ${
                  summary.differenceCents == null
                    ? ''
                    : summary.differenceCents < 0
                    ? 'text-red-600'
                    : summary.differenceCents > 0
                    ? 'text-orange-600'
                    : 'text-green-600'
                }`}
              >
                {summary.differenceCents != null
                  ? formatCurrency(summary.differenceCents)
                  : '-'}
              </div>
            </div>
          </div>

          {canExport && (
            <div className="mt-4 flex justify-end">
              <button
                onClick={handleExport}
                className="flex items-center gap-2 px-4 py-2 bg-leather-500 text-white rounded font-semibold"
              >
                <FileText size={16} /> 匯出結算報表
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
