/**
 * 儀表板 (Dashboard)
 *
 * 顯示銷售統計、圖表、營收趨勢。
 * 使用 Recharts 繪製圖表，數據從 Firestore 即時查詢。
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  BarChart, Bar, LineChart, Line, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { RefreshCw, TrendingUp, DollarSign, ShoppingCart, Users } from 'lucide-react';

import * as txService from '../../services/transactionService.js';
import * as productService from '../../services/productService.js';
import { formatCurrency, toDollars } from '../../utils/currency.js';
import { getSessionInfo } from '../../services/authService.js';

const COLORS = ['#a07050', '#b89a80', '#805f4a', '#cdb9a5', '#574236', '#e0d5c8'];

export default function Dashboard() {
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dateRange, setDateRange] = useState(7); // days

  useEffect(() => {
    (async () => {
      try {
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - dateRange);
        startDate.setHours(0, 0, 0, 0);

        const result = await txService.getTransactions({
          startDate,
          endDate: new Date(),
          maxResults: 2000,
        });
        setTransactions(Array.isArray(result) ? result : result.items || []);
      } catch (err) {
        console.error('Dashboard load failed:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [dateRange]);

  // 統計數據
  const stats = useMemo(() => {
    const valid = transactions.filter((t) => t.status !== 'voided');
    const sales = valid.filter((t) => t.type !== 'refund');
    const refunds = valid.filter((t) => t.type === 'refund');

    const totalRevenueCents = sales.reduce(
      (sum, t) => sum + (t.totalCents || t.totalAmount || 0), 0
    );
    const totalRefundCents = refunds.reduce(
      (sum, t) => sum + Math.abs(t.totalCents || t.totalAmount || 0), 0
    );

    return {
      transactionCount: sales.length,
      totalRevenueCents,
      totalRefundCents,
      netRevenueCents: totalRevenueCents - totalRefundCents,
      avgTransactionCents: sales.length
        ? Math.round(totalRevenueCents / sales.length)
        : 0,
    };
  }, [transactions]);

  // 每日營收趨勢
  const dailyData = useMemo(() => {
    const map = new Map();
    const valid = transactions.filter((t) => t.status !== 'voided' && t.type !== 'refund');

    for (const t of valid) {
      const ts = t.timestamp?.seconds
        ? new Date(t.timestamp.seconds * 1000)
        : new Date(t.timestamp);
      const key = ts.toISOString().slice(0, 10);
      const prev = map.get(key) || { date: key, revenue: 0, count: 0 };
      prev.revenue += toDollars(t.totalCents || t.totalAmount || 0);
      prev.count += 1;
      map.set(key, prev);
    }

    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [transactions]);

  // 付款方式分佈
  const paymentData = useMemo(() => {
    const map = new Map();
    const valid = transactions.filter((t) => t.status !== 'voided' && t.type !== 'refund');

    for (const t of valid) {
      const method = t.paymentMethod || 'Unknown';
      map.set(method, (map.get(method) || 0) + 1);
    }

    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }, [transactions]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <RefreshCw className="animate-spin text-brand-600" size={48} />
      </div>
    );
  }

  return (
    <div className="p-6 bg-brand-50 min-h-screen">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-brand-900">儀表板 Dashboard</h1>
        <select
          value={dateRange}
          onChange={(e) => setDateRange(Number(e.target.value))}
          className="p-2 border border-brand-200 rounded bg-white"
        >
          <option value={7}>過去 7 天</option>
          <option value={14}>過去 14 天</option>
          <option value={30}>過去 30 天</option>
          <option value={90}>過去 90 天</option>
        </select>
      </div>

      {/* KPI 卡片 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <KpiCard
          icon={DollarSign}
          label="淨營收"
          value={formatCurrency(stats.netRevenueCents)}
          color="text-green-700"
        />
        <KpiCard
          icon={ShoppingCart}
          label="交易筆數"
          value={stats.transactionCount}
          color="text-leather-600"
        />
        <KpiCard
          icon={TrendingUp}
          label="平均客單價"
          value={formatCurrency(stats.avgTransactionCents)}
          color="text-brand-700"
        />
        <KpiCard
          icon={Users}
          label="退款金額"
          value={formatCurrency(stats.totalRefundCents)}
          color="text-red-600"
        />
      </div>

      {/* 圖表區 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 每日營收折線圖 */}
        <div className="bg-white rounded-lg shadow-sm p-4">
          <h2 className="font-bold text-brand-800 mb-3">每日營收趨勢</h2>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={dailyData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e0d5c8" />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v) => `$${v.toFixed(2)}`} />
              <Line
                type="monotone"
                dataKey="revenue"
                stroke="#a07050"
                strokeWidth={2}
                dot={{ fill: '#a07050', r: 3 }}
                name="營收 ($)"
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* 每日交易量長條圖 */}
        <div className="bg-white rounded-lg shadow-sm p-4">
          <h2 className="font-bold text-brand-800 mb-3">每日交易量</h2>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={dailyData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e0d5c8" />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="count" fill="#b89a80" name="交易筆數" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* 付款方式圓餅圖 */}
        <div className="bg-white rounded-lg shadow-sm p-4">
          <h2 className="font-bold text-brand-800 mb-3">付款方式分佈</h2>
          <ResponsiveContainer width="100%" height={280}>
            <PieChart>
              <Pie
                data={paymentData}
                cx="50%"
                cy="50%"
                outerRadius={100}
                label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                dataKey="value"
              >
                {paymentData.map((_, idx) => (
                  <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                ))}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

function KpiCard({ icon: Icon, label, value, color }) {
  return (
    <div className="bg-white rounded-lg shadow-sm p-4">
      <div className="flex items-center gap-2 text-sm text-brand-500 mb-1">
        <Icon size={16} />
        {label}
      </div>
      <div className={`text-2xl font-bold ${color}`}>{value}</div>
    </div>
  );
}
