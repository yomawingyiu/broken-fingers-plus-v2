/**
 * BROKEN FINGERS PLUS v2 - 確認對話框元件
 *
 * 取代所有 window.confirm() 與 window.alert() 呼叫。
 * 支援 danger / warning / info 三種變體。
 * 內建鍵盤快捷鍵（Enter 確認、Escape 取消）與焦點陷阱。
 *
 * @module ConfirmDialog
 */

import React, { useEffect, useRef, useCallback } from 'react';

// ------------------------------------------------------------------
// 變體樣式設定
// ------------------------------------------------------------------

const VARIANT_STYLES = {
  danger: {
    icon: (
      <svg className="w-8 h-8 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M12 9v2m0 4h.01M10.29 3.86l-8.6 14.86A1 1 0 002.56 20h18.88a1 1 0 00.87-1.28l-8.6-14.86a1 1 0 00-1.72 0z" />
      </svg>
    ),
    confirmBtn: 'bg-red-600 hover:bg-red-700 focus:ring-red-500 text-white',
    headerColor: 'text-red-700',
  },
  warning: {
    icon: (
      <svg className="w-8 h-8 text-leather-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M12 9v2m0 4h.01M12 3l9.66 16.5H2.34L12 3z" />
      </svg>
    ),
    confirmBtn: 'bg-leather-500 hover:bg-leather-600 focus:ring-leather-400 text-white',
    headerColor: 'text-leather-700',
  },
  info: {
    icon: (
      <svg className="w-8 h-8 text-brand-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
    confirmBtn: 'bg-brand-600 hover:bg-brand-700 focus:ring-brand-500 text-white',
    headerColor: 'text-brand-700',
  },
};

// ------------------------------------------------------------------
// 焦點陷阱 hook
// ------------------------------------------------------------------

/**
 * 將鍵盤焦點限制在給定的容器 ref 內
 * @param {React.RefObject<HTMLElement>} containerRef
 * @param {boolean} active
 */
function useFocusTrap(containerRef, active) {
  useEffect(() => {
    if (!active || !containerRef.current) return;

    const container = containerRef.current;

    // 取得所有可聚焦元素
    const getFocusable = () =>
      container.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );

    // 初始聚焦至第一個按鈕
    const focusable = getFocusable();
    if (focusable.length > 0) {
      /** @type {HTMLElement} */ (focusable[0]).focus();
    }

    const handleKeyDown = (e) => {
      if (e.key !== 'Tab') return;

      const elems = getFocusable();
      if (elems.length === 0) return;

      const first = /** @type {HTMLElement} */ (elems[0]);
      const last = /** @type {HTMLElement} */ (elems[elems.length - 1]);

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    container.addEventListener('keydown', handleKeyDown);
    return () => container.removeEventListener('keydown', handleKeyDown);
  }, [containerRef, active]);
}

// ------------------------------------------------------------------
// 主元件
// ------------------------------------------------------------------

/**
 * 確認對話框
 *
 * @param {object} props
 * @param {boolean} props.isOpen - 是否顯示
 * @param {string} props.title - 標題文字
 * @param {string} props.message - 內容說明
 * @param {string} [props.confirmText='確認 (Confirm)'] - 確認按鈕文字
 * @param {string} [props.cancelText='取消 (Cancel)'] - 取消按鈕文字
 * @param {function} props.onConfirm - 確認回呼
 * @param {function} props.onCancel - 取消回呼
 * @param {'danger'|'warning'|'info'} [props.variant='info'] - 風格變體
 */
export default function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmText = '確認 (Confirm)',
  cancelText = '取消 (Cancel)',
  onConfirm,
  onCancel,
  variant = 'info',
}) {
  const dialogRef = useRef(null);
  const confirmBtnRef = useRef(null);
  const style = VARIANT_STYLES[variant] || VARIANT_STYLES.info;

  // 焦點陷阱
  useFocusTrap(dialogRef, isOpen);

  // 鍵盤快捷鍵
  const handleKeyDown = useCallback(
    (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel?.();
      }
      if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
        e.preventDefault();
        onConfirm?.();
      }
    },
    [onConfirm, onCancel]
  );

  // 防止背景滾動
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[9000] flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-message"
      onKeyDown={handleKeyDown}
    >
      {/* 遮罩 */}
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        onClick={onCancel}
        aria-hidden="true"
      />

      {/* 對話框 */}
      <div
        ref={dialogRef}
        className="relative bg-white rounded-xl shadow-2xl max-w-md w-full mx-4 p-6 animate-scale-in"
      >
        {/* 圖示 + 標題 */}
        <div className="flex items-start gap-4 mb-4">
          <div className="shrink-0 mt-0.5">{style.icon}</div>
          <div>
            <h2
              id="confirm-dialog-title"
              className={`text-lg font-bold ${style.headerColor}`}
            >
              {title}
            </h2>
            <p
              id="confirm-dialog-message"
              className="mt-2 text-sm text-gray-600 leading-relaxed whitespace-pre-wrap"
            >
              {message}
            </p>
          </div>
        </div>

        {/* 按鈕列 */}
        <div className="flex justify-end gap-3 mt-6">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition focus:outline-none focus:ring-2 focus:ring-gray-400"
          >
            {cancelText}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 text-sm font-medium rounded-lg transition focus:outline-none focus:ring-2 ${style.confirmBtn}`}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
