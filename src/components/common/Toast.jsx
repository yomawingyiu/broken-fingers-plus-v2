/**
 * BROKEN FINGERS PLUS v2 - Toast 通知系統
 *
 * 取代所有 alert() 呼叫，提供非阻塞式通知。
 * 支援 success / error / warning / info 四種類型。
 *
 * 使用方式：
 *   1. 在 App 根層包裹 <ToastProvider>
 *   2. 在子元件中呼叫 const toast = useToast();
 *   3. toast.success('操作成功');
 *
 * @module Toast
 */

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
  useEffect,
} from 'react';

// ------------------------------------------------------------------
// 常數
// ------------------------------------------------------------------

/** @type {number} 預設自動關閉時間（毫秒） */
const DEFAULT_DURATION = 4000;

/** Toast 變體對應的樣式與圖示 */
const VARIANTS = {
  success: {
    bg: 'bg-brand-600',
    border: 'border-brand-700',
    icon: (
      <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
      </svg>
    ),
    label: '成功',
  },
  error: {
    bg: 'bg-red-600',
    border: 'border-red-700',
    icon: (
      <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
      </svg>
    ),
    label: '錯誤',
  },
  warning: {
    bg: 'bg-leather-500',
    border: 'border-leather-600',
    icon: (
      <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M12 3l9.66 16.5H2.34L12 3z" />
      </svg>
    ),
    label: '警告',
  },
  info: {
    bg: 'bg-blue-600',
    border: 'border-blue-700',
    icon: (
      <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01" />
      </svg>
    ),
    label: '資訊',
  },
};

// ------------------------------------------------------------------
// Context
// ------------------------------------------------------------------

const ToastContext = createContext(null);

/**
 * 取得 Toast 操作方法
 * @returns {{ success: function, error: function, warning: function, info: function, dismiss: function }}
 */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast 必須在 <ToastProvider> 內使用');
  }
  return ctx;
}

// ------------------------------------------------------------------
// 單一 Toast 元件
// ------------------------------------------------------------------

/**
 * @param {object} props
 * @param {string} props.id
 * @param {'success'|'error'|'warning'|'info'} props.variant
 * @param {string} props.message
 * @param {function} props.onDismiss
 */
function ToastItem({ id, variant, message, onDismiss }) {
  const v = VARIANTS[variant] || VARIANTS.info;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={`
        flex items-start gap-3 px-4 py-3 rounded-lg shadow-lg border text-white
        ${v.bg} ${v.border}
        animate-slide-in-right
        max-w-sm w-full pointer-events-auto
      `}
    >
      {v.icon}
      <p className="text-sm flex-1 break-words">{message}</p>
      <button
        type="button"
        onClick={() => onDismiss(id)}
        className="shrink-0 ml-2 text-white/70 hover:text-white transition"
        aria-label="關閉通知 (Dismiss)"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

// ------------------------------------------------------------------
// Provider
// ------------------------------------------------------------------

let _toastIdCounter = 0;

/**
 * Toast 提供者 — 包裹應用程式根層
 * @param {{ children: React.ReactNode, defaultDuration?: number }} props
 */
export function ToastProvider({ children, defaultDuration = DEFAULT_DURATION }) {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef({});

  /** 移除一則 toast */
  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    if (timersRef.current[id]) {
      clearTimeout(timersRef.current[id]);
      delete timersRef.current[id];
    }
  }, []);

  /** 新增一則 toast */
  const addToast = useCallback(
    (variant, message, duration) => {
      const id = `toast-${++_toastIdCounter}`;
      const ms = typeof duration === 'number' ? duration : defaultDuration;

      setToasts((prev) => [...prev, { id, variant, message }]);

      if (ms > 0) {
        timersRef.current[id] = setTimeout(() => dismiss(id), ms);
      }

      return id;
    },
    [defaultDuration, dismiss]
  );

  // 清理定時器
  useEffect(() => {
    return () => {
      Object.values(timersRef.current).forEach(clearTimeout);
    };
  }, []);

  /** @type {object} 暴露的 API */
  const api = React.useMemo(
    () => ({
      /** @param {string} msg @param {number} [duration] */
      success: (msg, duration) => addToast('success', msg, duration),
      /** @param {string} msg @param {number} [duration] */
      error: (msg, duration) => addToast('error', msg, duration),
      /** @param {string} msg @param {number} [duration] */
      warning: (msg, duration) => addToast('warning', msg, duration),
      /** @param {string} msg @param {number} [duration] */
      info: (msg, duration) => addToast('info', msg, duration),
      dismiss,
    }),
    [addToast, dismiss]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}

      {/* Toast 容器 — 右上角固定定位 */}
      <div
        aria-label="通知區域 (Notifications)"
        className="fixed top-4 right-4 z-[9999] flex flex-col gap-2 pointer-events-none"
      >
        {toasts.map((t) => (
          <ToastItem
            key={t.id}
            id={t.id}
            variant={t.variant}
            message={t.message}
            onDismiss={dismiss}
          />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export default ToastProvider;
