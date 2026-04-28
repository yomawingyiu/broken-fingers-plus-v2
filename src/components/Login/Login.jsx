/**
 * 登入頁面 (Login)
 *
 * 修復 C1：移除硬編碼帳密，改用 Firebase Auth。
 * 支援 email/password 登入。
 */

import React, { useState } from 'react';
import { LogIn, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { login } from '../../services/authService.js';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!email.trim() || !password) {
      setError('請輸入電子郵件及密碼。');
      return;
    }

    setLoading(true);
    try {
      await login(email.trim(), password);
      // onAuthChange in App.jsx will handle the redirect
    } catch (err) {
      const code = err.code || '';
      if (code === 'auth/user-not-found' || code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setError('帳號或密碼錯誤。');
      } else if (code === 'auth/too-many-requests') {
        setError('登入嘗試次數過多，請稍後再試。');
      } else {
        setError('登入失敗，請稍後再試。');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-brand-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-brand-900">BROKEN FINGERS</h1>
          <p className="text-brand-500 text-sm mt-1">PLUS — POS System</p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-xl shadow-lg p-6 space-y-4"
        >
          <h2 className="text-lg font-semibold text-brand-800 text-center">
            員工登入
          </h2>

          {error && (
            <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded text-red-700 text-sm">
              <AlertCircle size={16} />
              {error}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-brand-700 mb-1">
              電子郵件
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="staff@example.com"
              className="w-full p-3 border border-brand-200 rounded-lg focus:ring-2 focus:ring-leather-400 focus:border-leather-400 outline-none"
              autoComplete="email"
              autoFocus
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-brand-700 mb-1">
              密碼
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full p-3 pr-10 border border-brand-200 rounded-lg focus:ring-2 focus:ring-leather-400 focus:border-leather-400 outline-none"
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-brand-400 hover:text-brand-600"
                tabIndex={-1}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-leather-500 hover:bg-leather-600 disabled:opacity-50 text-white font-semibold rounded-lg flex items-center justify-center gap-2"
          >
            {loading ? (
              <span className="animate-spin inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full" />
            ) : (
              <LogIn size={18} />
            )}
            {loading ? '登入中…' : '登入'}
          </button>
        </form>

        <p className="text-center text-xs text-brand-400 mt-6">
          v2.0 — Security Hardened
        </p>
      </div>
    </div>
  );
}
