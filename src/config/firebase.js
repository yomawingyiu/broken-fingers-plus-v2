/**
 * Firebase 設定與初始化
 *
 * ⚠️  警告：絕對不要在原始碼中硬編碼 API 金鑰或其他機密資訊！
 *     所有機密設定必須透過環境變數 (.env) 載入。
 *     請參閱 .env.example 取得所需變數清單。
 *
 * WARNING: NEVER hardcode API keys or credentials in source code!
 *          All secrets MUST be loaded from environment variables (.env).
 */

import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  enableIndexedDbPersistence,
} from 'firebase/firestore';

// ------------------------------------------------------------------
// Firebase 設定 — 所有值皆來自環境變數
// ------------------------------------------------------------------
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// 檢查必要環境變數是否已設定
if (!firebaseConfig.apiKey) {
  throw new Error(
    '[Firebase] VITE_FIREBASE_API_KEY 環境變數未設定。' +
    '請建立 .env 檔案並填入 Firebase 專案設定。'
  );
}

// ------------------------------------------------------------------
// 初始化 Firebase
// ------------------------------------------------------------------
const app = initializeApp(firebaseConfig);

/** Firebase Authentication 實例 */
const auth = getAuth(app);

/** Cloud Firestore 實例 */
const db = getFirestore(app);

// ------------------------------------------------------------------
// 啟用 Firestore 離線持久化（IndexedDB）
// 此功能讓 POS 系統在網路斷線時仍可繼續運作
// ------------------------------------------------------------------
enableIndexedDbPersistence(db).catch((err) => {
  if (err.code === 'failed-precondition') {
    // 多個分頁同時開啟時只能在一個分頁啟用持久化
    console.warn(
      '[Firestore] 離線持久化啟用失敗：已有其他分頁使用中。'
    );
  } else if (err.code === 'unimplemented') {
    // 瀏覽器不支援 IndexedDB
    console.warn(
      '[Firestore] 離線持久化啟用失敗：此瀏覽器不支援。'
    );
  }
});

// ------------------------------------------------------------------
// 本地開發模擬器（僅在開發環境啟用）
// ------------------------------------------------------------------
if (import.meta.env.DEV && import.meta.env.VITE_USE_EMULATORS === 'true') {
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, 'localhost', 8080);
  console.info('[Firebase] 已連接至本地模擬器。');
}

export { app, auth, db };
export default app;
