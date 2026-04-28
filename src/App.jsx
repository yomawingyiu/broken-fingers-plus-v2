/**
 * App — 主路由配置
 *
 * 使用 HashRouter（與原版一致）+ React.lazy code-splitting。
 * 未登入時顯示登入頁面，登入後依角色決定可見路由。
 */

import React, { Suspense, lazy, useState, useEffect } from 'react';
import { Routes, Route, Navigate, NavLink } from 'react-router-dom';
import {
  ShoppingCart,
  Package,
  Receipt,
  Users,
  BarChart3,
  Settings as SettingsIcon,
  DollarSign,
  ClipboardList,
  LogOut,
  RefreshCw,
} from 'lucide-react';

import { onAuthStateChanged, logout, getSessionInfo } from './services/authService.js';
import { hasPermission, PERMISSION_NAMES } from './utils/auth.js';
import Login from './components/Login/Login.jsx';

// Lazy-loaded routes (code splitting)
const POS = lazy(() => import('./components/POS/POS.jsx'));
const Inventory = lazy(() => import('./components/Inventory/Inventory.jsx'));
const Transactions = lazy(() => import('./components/Transactions/Transactions.jsx'));
const Customers = lazy(() => import('./components/Customers/Customers.jsx'));
const CashSettlement = lazy(() => import('./components/CashSettlement/CashSettlement.jsx'));
const CustomOrders = lazy(() => import('./components/CustomOrders/CustomOrders.jsx'));
const Dashboard = lazy(() => import('./components/Dashboard/Dashboard.jsx'));
const Settings = lazy(() => import('./components/Settings/Settings.jsx'));

const LoadingFallback = () => (
  <div className="flex items-center justify-center h-screen">
    <RefreshCw className="animate-spin text-brand-600" size={48} />
  </div>
);

const NAV_ITEMS = [
  { path: '/pos', label: 'POS', icon: ShoppingCart, permission: null },
  { path: '/inventory', label: '庫存', icon: Package, permission: null },
  { path: '/transactions', label: '交易', icon: Receipt, permission: null },
  { path: '/customers', label: '客戶', icon: Users, permission: null },
  { path: '/cash-settlement', label: '日結', icon: DollarSign, permission: null },
  { path: '/custom-orders', label: '訂單', icon: ClipboardList, permission: null },
  { path: '/dashboard', label: '報表', icon: BarChart3, permission: PERMISSION_NAMES.VIEW_REPORTS },
  { path: '/settings', label: '設定', icon: SettingsIcon, permission: PERMISSION_NAMES.MANAGE_SETTINGS },
];

export default function App() {
  const [user, setUser] = useState(undefined); // undefined = loading
  const [session, setSession] = useState(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(async (firebaseUser) => {
      if (firebaseUser) {
        try {
          const info = await getSessionInfo();
          setSession(info);
          setUser(firebaseUser);
        } catch {
          setUser(null);
          setSession(null);
        }
      } else {
        setUser(null);
        setSession(null);
      }
    });
    return unsubscribe;
  }, []);

  const handleLogout = async () => {
    try {
      await logout();
    } catch (err) {
      console.error('Logout failed:', err);
    }
  };

  // 載入中
  if (user === undefined) {
    return <LoadingFallback />;
  }

  // 未登入
  if (!user) {
    return <Login />;
  }

  const role = session?.role || 'cashier';

  return (
    <div className="flex h-screen bg-brand-50">
      {/* 側邊欄 */}
      <nav className="w-56 bg-brand-900 text-brand-100 flex flex-col shrink-0">
        <div className="p-4 border-b border-brand-700">
          <h1 className="text-lg font-bold text-white">BROKEN FINGERS</h1>
          <p className="text-xs text-brand-400 mt-1">PLUS</p>
        </div>

        <div className="flex-1 overflow-y-auto py-2">
          {NAV_ITEMS.filter(
            (item) =>
              !item.permission || hasPermission(role, item.permission)
          ).map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              className={({ isActive }) =>
                `flex items-center gap-3 px-4 py-3 text-sm transition-colors ${
                  isActive
                    ? 'bg-leather-600 text-white font-semibold'
                    : 'text-brand-300 hover:bg-brand-800 hover:text-white'
                }`
              }
            >
              <item.icon size={18} />
              {item.label}
            </NavLink>
          ))}
        </div>

        <div className="border-t border-brand-700 p-3">
          <div className="text-xs text-brand-400 mb-2">
            {session?.staffName || user.email || 'User'}
            <span className="ml-1 px-1.5 py-0.5 bg-brand-700 rounded text-[10px]">
              {role}
            </span>
          </div>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2 text-xs text-brand-400 hover:text-white transition-colors"
          >
            <LogOut size={14} /> 登出
          </button>
        </div>
      </nav>

      {/* 主內容 */}
      <main className="flex-1 overflow-y-auto">
        <Suspense fallback={<LoadingFallback />}>
          <Routes>
            <Route path="/pos" element={<POS />} />
            <Route path="/inventory" element={<Inventory />} />
            <Route path="/transactions" element={<Transactions />} />
            <Route path="/customers" element={<Customers />} />
            <Route path="/cash-settlement" element={<CashSettlement />} />
            <Route path="/custom-orders" element={<CustomOrders />} />
            <Route
              path="/dashboard"
              element={
                hasPermission(role, PERMISSION_NAMES.VIEW_REPORTS) ? (
                  <Dashboard />
                ) : (
                  <Navigate to="/pos" replace />
                )
              }
            />
            <Route
              path="/settings"
              element={
                hasPermission(role, PERMISSION_NAMES.MANAGE_SETTINGS) ? (
                  <Settings />
                ) : (
                  <Navigate to="/pos" replace />
                )
              }
            />
            <Route path="*" element={<Navigate to="/pos" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}
