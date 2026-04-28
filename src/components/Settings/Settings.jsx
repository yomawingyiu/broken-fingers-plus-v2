/**
 * 系統設定 (Settings)
 *
 * 修復項目：
 * - C8: 備份還原使用 validateBackupData 驗證
 * - URL 驗證 (必須是 https)
 * - 角色檢查：data management 只有 admin 可以存取
 * - 不洩漏錯誤物件給使用者
 * - 一致使用 ConfirmDialog
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Save, Download, Upload, Trash2, Plus, Edit2, X, RefreshCw, MapPin, User } from 'lucide-react';

import { validateBackupData, validateMarket, validateStaff, generateSecureId, sanitizeInput } from '../../utils/validation.js';
import { hasPermission, PERMISSIONS, ROLES } from '../../utils/auth.js';
import { logAudit, ACTION_TYPES } from '../../utils/audit.js';

import * as settingsService from '../../services/settingsService.js';
import { getSessionInfo } from '../../services/authService.js';

import { useToast } from '../common/Toast.jsx';
import ConfirmDialog from '../common/ConfirmDialog.jsx';

const TABS = [
  { key: 'markets', label: '市集 Markets' },
  { key: 'staff', label: '員工 Staff' },
  { key: 'reports', label: '報表設定 Reports' },
  { key: 'data', label: '資料管理 Data', adminOnly: true },
];

export default function Settings() {
  const toast = useToast();
  const [session, setSession] = useState(null);
  const [activeTab, setActiveTab] = useState('markets');
  const [markets, setMarkets] = useState([]);
  const [staff, setStaff] = useState([]);
  const [reportConfig, setReportConfig] = useState({ backendUrl: '', recipientEmail: '' });
  const [editingMarket, setEditingMarket] = useState(null);
  const [editingStaff, setEditingStaff] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);
  const [restoreFile, setRestoreFile] = useState(null);

  const isAdmin = session?.role === ROLES?.ADMIN || session?.role === 'admin';
  const canManageSettings = hasPermission(session?.role, PERMISSIONS.MANAGE_SETTINGS);
  const canRestore = hasPermission(session?.role, PERMISSIONS.RESTORE_BACKUP);

  useEffect(() => {
    (async () => {
      try {
        const [s, m, st, rc] = await Promise.all([
          getSessionInfo(),
          settingsService.getMarkets(),
          settingsService.getStaff(),
          settingsService.getReportConfig(),
        ]);
        setSession(s);
        setMarkets(m);
        setStaff(st);
        setReportConfig(rc || { backendUrl: '', recipientEmail: '' });
      } catch (err) {
        toast.error(`載入失敗：${err.message}`);
      }
    })();
  }, [toast]);

  // ───── 市集儲存 ─────
  const saveMarket = useCallback(async () => {
    if (!editingMarket) return;
    const validation = validateMarket(editingMarket);
    if (!validation.valid) {
      toast.error(validation.errors.join('; '));
      return;
    }
    const cleaned = {
      ...editingMarket,
      id: editingMarket.id || generateSecureId(),
      name: sanitizeInput(editingMarket.name, 100),
      location: sanitizeInput(editingMarket.location || '', 200),
    };
    try {
      await settingsService.saveMarket(cleaned);
      await logAudit(
        ACTION_TYPES.SETTINGS_CHANGED,
        { type: 'market', after: cleaned },
        { staffId: session?.staffId }
      );
      setMarkets((prev) => {
        const exists = prev.find((m) => m.id === cleaned.id);
        return exists
          ? prev.map((m) => (m.id === cleaned.id ? cleaned : m))
          : [...prev, cleaned];
      });
      setEditingMarket(null);
      toast.success('市集已儲存');
    } catch (err) {
      toast.error('儲存失敗，請稍後再試');
    }
  }, [editingMarket, session, toast]);

  // ───── 員工儲存 ─────
  const saveStaff = useCallback(async () => {
    if (!editingStaff) return;
    const validation = validateStaff(editingStaff);
    if (!validation.valid) {
      toast.error(validation.errors.join('; '));
      return;
    }
    const cleaned = {
      ...editingStaff,
      id: editingStaff.id || generateSecureId(),
      name: sanitizeInput(editingStaff.name, 100),
      role: editingStaff.role || 'cashier',
    };
    try {
      await settingsService.saveStaff(cleaned);
      await logAudit(
        ACTION_TYPES.SETTINGS_CHANGED,
        { type: 'staff', after: cleaned },
        { staffId: session?.staffId }
      );
      setStaff((prev) => {
        const exists = prev.find((s) => s.id === cleaned.id);
        return exists
          ? prev.map((s) => (s.id === cleaned.id ? cleaned : s))
          : [...prev, cleaned];
      });
      setEditingStaff(null);
      toast.success('員工已儲存');
    } catch (err) {
      toast.error('儲存失敗，請稍後再試');
    }
  }, [editingStaff, session, toast]);

  // ───── 報表設定儲存 ─────
  const saveReportConfig = useCallback(async () => {
    // URL 驗證 (必須 https)
    if (reportConfig.backendUrl) {
      try {
        const url = new URL(reportConfig.backendUrl);
        if (url.protocol !== 'https:') {
          toast.error('Backend URL 必須使用 HTTPS');
          return;
        }
      } catch {
        toast.error('Backend URL 格式不正確');
        return;
      }
    }
    try {
      await settingsService.saveReportConfig(reportConfig);
      await logAudit(
        ACTION_TYPES.SETTINGS_CHANGED,
        { type: 'reportConfig', after: reportConfig },
        { staffId: session?.staffId }
      );
      toast.success('報表設定已儲存');
    } catch (err) {
      toast.error('儲存失敗');
    }
  }, [reportConfig, session, toast]);

  // ───── 備份下載 ─────
  const downloadBackup = useCallback(async () => {
    try {
      const data = await settingsService.exportFullBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bf_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      localStorage.setItem('bf_last_backup_date', Date.now().toString());
      toast.success('備份已下載');
    } catch (err) {
      toast.error('備份失敗');
    }
  }, [toast]);

  // ───── 備份還原 (使用 validateBackupData) ─────
  const performRestore = useCallback(async () => {
    if (!restoreFile) return;
    if (!canRestore) {
      toast.error('權限不足');
      return;
    }
    try {
      const text = await restoreFile.text();
      const data = JSON.parse(text);
      const validation = validateBackupData(data);
      if (!validation.valid) {
        toast.error(`備份檔無效：${validation.errors.join('; ')}`);
        return;
      }
      await settingsService.restoreFullBackup(data);
      await logAudit(
        ACTION_TYPES.BACKUP_RESTORED,
        {
          fileName: restoreFile.name,
          recordCounts: {
            products: data.products?.length || 0,
            customers: data.customers?.length || 0,
            transactions: data.transactions?.length || 0,
          },
        },
        { staffId: session?.staffId }
      );
      toast.success('備份已還原，請重新整理頁面');
      setRestoreFile(null);
      setConfirmAction(null);
    } catch (err) {
      // 不洩漏 raw error 物件
      console.error('Restore error:', err);
      toast.error('還原失敗，請確認檔案格式正確');
    }
  }, [restoreFile, canRestore, session, toast]);

  return (
    <div className="p-6 bg-brand-50 min-h-screen">
      <h1 className="text-2xl font-bold text-brand-900 mb-4">系統設定 (Settings)</h1>

      {/* Tab 列 */}
      <div className="flex gap-2 mb-4 border-b border-brand-200">
        {TABS.filter((t) => !t.adminOnly || isAdmin).map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`px-4 py-2 ${
              activeTab === tab.key
                ? 'bg-leather-500 text-white rounded-t'
                : 'text-brand-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 市集 Tab */}
      {activeTab === 'markets' && (
        <div className="bg-white rounded-lg p-4 shadow-sm">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-bold">市集列表</h2>
            {canManageSettings && (
              <button
                onClick={() =>
                  setEditingMarket({ id: null, name: '', location: '' })
                }
                className="px-3 py-1 bg-leather-500 text-white rounded text-sm flex items-center gap-1"
              >
                <Plus size={14} /> 新增
              </button>
            )}
          </div>
          <div className="space-y-2">
            {markets.map((m) => (
              <div
                key={m.id}
                className="flex justify-between items-center p-3 bg-brand-50 rounded"
              >
                <div>
                  <div className="font-semibold flex items-center gap-2">
                    <MapPin size={14} className="text-brand-400" />
                    {m.name}
                  </div>
                  <div className="text-xs text-brand-500">{m.location}</div>
                </div>
                {canManageSettings && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => setEditingMarket({ ...m })}
                      className="p-2 bg-white rounded"
                    >
                      <Edit2 size={14} />
                    </button>
                    <button
                      onClick={() =>
                        setConfirmAction({
                          type: 'deleteMarket',
                          target: m,
                          message: `確定刪除市集「${m.name}」？`,
                        })
                      }
                      className="p-2 bg-red-100 text-red-600 rounded"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 員工 Tab */}
      {activeTab === 'staff' && (
        <div className="bg-white rounded-lg p-4 shadow-sm">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-bold">員工列表</h2>
            {canManageSettings && (
              <button
                onClick={() =>
                  setEditingStaff({ id: null, name: '', role: 'cashier' })
                }
                className="px-3 py-1 bg-leather-500 text-white rounded text-sm flex items-center gap-1"
              >
                <Plus size={14} /> 新增
              </button>
            )}
          </div>
          <div className="space-y-2">
            {staff.map((s) => (
              <div
                key={s.id}
                className="flex justify-between items-center p-3 bg-brand-50 rounded"
              >
                <div>
                  <div className="font-semibold flex items-center gap-2">
                    <User size={14} className="text-brand-400" />
                    {s.name}
                  </div>
                  <div className="text-xs text-brand-500">{s.role}</div>
                </div>
                {canManageSettings && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => setEditingStaff({ ...s })}
                      className="p-2 bg-white rounded"
                    >
                      <Edit2 size={14} />
                    </button>
                    <button
                      onClick={() =>
                        setConfirmAction({
                          type: 'deleteStaff',
                          target: s,
                          message: `確定刪除員工「${s.name}」？`,
                        })
                      }
                      className="p-2 bg-red-100 text-red-600 rounded"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 報表設定 Tab */}
      {activeTab === 'reports' && (
        <div className="bg-white rounded-lg p-4 shadow-sm space-y-3">
          <div>
            <label className="text-sm text-brand-700">
              Google Apps Script Backend URL (必須 HTTPS)
            </label>
            <input
              type="url"
              value={reportConfig.backendUrl}
              onChange={(e) =>
                setReportConfig({ ...reportConfig, backendUrl: e.target.value })
              }
              className="w-full p-2 border border-brand-200 rounded"
              placeholder="https://script.google.com/..."
            />
          </div>
          <div>
            <label className="text-sm text-brand-700">收件電郵</label>
            <input
              type="email"
              value={reportConfig.recipientEmail}
              onChange={(e) =>
                setReportConfig({ ...reportConfig, recipientEmail: e.target.value })
              }
              className="w-full p-2 border border-brand-200 rounded"
            />
          </div>
          <button
            onClick={saveReportConfig}
            className="px-4 py-2 bg-leather-500 text-white rounded flex items-center gap-2"
          >
            <Save size={14} /> 儲存
          </button>
        </div>
      )}

      {/* 資料管理 Tab (僅 admin) */}
      {activeTab === 'data' && isAdmin && (
        <div className="bg-white rounded-lg p-4 shadow-sm space-y-4">
          <div>
            <h3 className="font-bold mb-2">下載完整備份</h3>
            <button
              onClick={downloadBackup}
              className="px-4 py-2 bg-brand-600 text-white rounded flex items-center gap-2"
            >
              <Download size={14} /> 下載備份 JSON
            </button>
          </div>
          <div className="border-t border-brand-100 pt-4">
            <h3 className="font-bold mb-2 text-red-600">還原備份 (危險操作)</h3>
            <input
              type="file"
              accept=".json"
              onChange={(e) => setRestoreFile(e.target.files[0])}
              className="mb-2"
            />
            {restoreFile && (
              <button
                onClick={() =>
                  setConfirmAction({
                    type: 'restore',
                    message: `此操作將替換所有資料 (${restoreFile.name})。無法復原。確定繼續嗎？`,
                  })
                }
                className="px-4 py-2 bg-red-500 text-white rounded flex items-center gap-2"
              >
                <Upload size={14} /> 還原備份
              </button>
            )}
          </div>
        </div>
      )}

      {/* 編輯市集 Modal */}
      {editingMarket && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-40">
          <div className="bg-white rounded-xl p-6 max-w-md w-full">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-xl">
                {editingMarket.id ? '編輯市集' : '新增市集'}
              </h3>
              <button onClick={() => setEditingMarket(null)}>
                <X />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="text"
                placeholder="市集名稱"
                maxLength={100}
                value={editingMarket.name}
                onChange={(e) =>
                  setEditingMarket({ ...editingMarket, name: e.target.value })
                }
                className="w-full p-2 border border-brand-200 rounded"
              />
              <input
                type="text"
                placeholder="地點"
                maxLength={200}
                value={editingMarket.location || ''}
                onChange={(e) =>
                  setEditingMarket({ ...editingMarket, location: e.target.value })
                }
                className="w-full p-2 border border-brand-200 rounded"
              />
            </div>
            <div className="flex gap-2 mt-4">
              <button
                onClick={saveMarket}
                className="flex-1 py-2 bg-leather-500 text-white rounded"
              >
                儲存
              </button>
              <button
                onClick={() => setEditingMarket(null)}
                className="flex-1 py-2 bg-brand-100 rounded"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 編輯員工 Modal */}
      {editingStaff && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-40">
          <div className="bg-white rounded-xl p-6 max-w-md w-full">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-xl">
                {editingStaff.id ? '編輯員工' : '新增員工'}
              </h3>
              <button onClick={() => setEditingStaff(null)}>
                <X />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="text"
                placeholder="員工姓名"
                maxLength={100}
                value={editingStaff.name}
                onChange={(e) =>
                  setEditingStaff({ ...editingStaff, name: e.target.value })
                }
                className="w-full p-2 border border-brand-200 rounded"
              />
              <select
                value={editingStaff.role}
                onChange={(e) =>
                  setEditingStaff({ ...editingStaff, role: e.target.value })
                }
                className="w-full p-2 border border-brand-200 rounded"
              >
                <option value="cashier">收銀員 Cashier</option>
                <option value="manager">經理 Manager</option>
                <option value="admin">管理員 Admin</option>
              </select>
            </div>
            <div className="flex gap-2 mt-4">
              <button
                onClick={saveStaff}
                className="flex-1 py-2 bg-leather-500 text-white rounded"
              >
                儲存
              </button>
              <button
                onClick={() => setEditingStaff(null)}
                className="flex-1 py-2 bg-brand-100 rounded"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 統一確認對話框 */}
      <ConfirmDialog
        isOpen={!!confirmAction}
        title="確認操作"
        message={confirmAction?.message}
        confirmText="確認"
        cancelText="取消"
        variant={confirmAction?.type === 'restore' ? 'danger' : 'warning'}
        onConfirm={async () => {
          if (confirmAction?.type === 'restore') {
            await performRestore();
          } else if (confirmAction?.type === 'deleteMarket') {
            await settingsService.deleteMarket(confirmAction.target.id);
            setMarkets(markets.filter((m) => m.id !== confirmAction.target.id));
            toast.success('市集已刪除');
            setConfirmAction(null);
          } else if (confirmAction?.type === 'deleteStaff') {
            await settingsService.deleteStaff(confirmAction.target.id);
            setStaff(staff.filter((s) => s.id !== confirmAction.target.id));
            toast.success('員工已刪除');
            setConfirmAction(null);
          }
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
