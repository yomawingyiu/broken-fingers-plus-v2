/**
 * 身份驗證服務 (Authentication Service)
 *
 * 修正項目：
 *  - 移除硬編碼登入憑證，改用 Firebase Email/Password Auth
 *  - 移除 sessionStorage 布林旗標，改用 Firebase Auth 狀態
 *  - 新增角色管理（透過 custom claims）
 *
 * 角色層級：admin > manager > cashier
 */

import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged as firebaseOnAuthStateChanged,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../config/firebase.js';

// ------------------------------------------------------------------
// 內部快取 — 避免重複讀取 custom claims
// ------------------------------------------------------------------
let _cachedRole = null;
let _cachedSessionInfo = null;

/**
 * 登入
 * @param {string} email - 使用者電子郵件
 * @param {string} password - 密碼
 * @returns {Promise<import('firebase/auth').UserCredential>} Firebase 登入結果
 */
export async function login(email, password) {
  if (!email || !password) {
    throw new Error('電子郵件與密碼為必填欄位。');
  }
  const credential = await signInWithEmailAndPassword(auth, email, password);

  // 登入後立即取得角色，強制重新整理 token 以取得最新 custom claims
  await credential.user.getIdToken(true);
  _cachedRole = null;
  _cachedSessionInfo = null;

  return credential;
}

/**
 * 登出 — 清除 Firebase Auth 狀態與內部快取
 * @returns {Promise<void>}
 */
export async function logout() {
  _cachedRole = null;
  _cachedSessionInfo = null;
  await signOut(auth);
}

/**
 * 訂閱認證狀態變更
 * @param {function(import('firebase/auth').User | null): void} callback - 狀態變更回呼
 * @returns {function} 取消訂閱函式
 */
export function onAuthStateChanged(callback) {
  return firebaseOnAuthStateChanged(auth, (user) => {
    if (!user) {
      _cachedRole = null;
      _cachedSessionInfo = null;
    }
    callback(user);
  });
}

/**
 * 取得目前已登入的使用者（含角色）
 * @returns {Promise<{uid: string, email: string, role: string} | null>}
 */
export async function getCurrentUser() {
  const user = auth.currentUser;
  if (!user) return null;

  const role = await getUserRole();
  return {
    uid: user.uid,
    email: user.email,
    role,
  };
}

/**
 * 從 custom claims 讀取使用者角色
 * @returns {Promise<string>} 角色字串：'admin' | 'manager' | 'cashier'
 */
export async function getUserRole() {
  const user = auth.currentUser;
  if (!user) throw new Error('使用者未登入，無法取得角色。');

  if (_cachedRole) return _cachedRole;

  const tokenResult = await user.getIdTokenResult();
  const role = tokenResult.claims.role || 'cashier'; // 預設為 cashier
  _cachedRole = role;
  return role;
}

/**
 * 建立員工帳號（僅限管理員）
 * 透過呼叫 Cloud Function 來建立使用者並設定 custom claims。
 *
 * @param {string} email - 新員工的電子郵件
 * @param {string} password - 初始密碼
 * @param {'admin' | 'manager' | 'cashier'} role - 指派角色
 * @returns {Promise<{uid: string}>} 新建使用者的 UID
 */
export async function createStaffAccount(email, password, role) {
  // 驗證目前使用者是否為管理員
  const currentRole = await getUserRole();
  if (currentRole !== 'admin') {
    throw new Error('權限不足：僅管理員可建立員工帳號。');
  }

  const validRoles = ['admin', 'manager', 'cashier'];
  if (!validRoles.includes(role)) {
    throw new Error(`無效的角色：${role}。允許的角色為：${validRoles.join(', ')}。`);
  }

  // 呼叫 Cloud Function 建立使用者（因為 client SDK 無法設定 custom claims）
  const idToken = await auth.currentUser.getIdToken();
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
  const region = import.meta.env.VITE_CLOUD_FUNCTIONS_REGION || 'asia-east1';

  const response = await fetch(
    `https://${region}-${projectId}.cloudfunctions.net/createStaffAccount`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ email, password, role }),
    }
  );

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(
      errorBody.message || `建立員工帳號失敗 (HTTP ${response.status})。`
    );
  }

  return response.json();
}

/**
 * 要求已驗證 — 若未登入則拋出錯誤
 * 用於保護需要登入的操作。
 *
 * @returns {import('firebase/auth').User} 目前使用者
 * @throws {Error} 若使用者未登入
 */
export function requireAuth() {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('此操作需要登入。請先登入系統。');
  }
  return user;
}

/**
 * 取得目前登入工作階段資訊
 * @returns {Promise<{uid: string, email: string, role: string, staffId: string, marketId: string}>}
 */
export async function getSessionInfo() {
  const user = requireAuth();

  if (_cachedSessionInfo) return _cachedSessionInfo;

  const role = await getUserRole();

  // 從 Firestore staff 文件取得 staffId 與 marketId
  let staffId = user.uid;
  let staffName = user.email;
  let marketId = '';

  try {
    const staffDoc = await getDoc(doc(db, 'staff', user.uid));
    if (staffDoc.exists()) {
      const data = staffDoc.data();
      staffId = data.staffId || user.uid;
      staffName = data.name || user.email;
      marketId = data.marketId || '';
    }
  } catch (err) {
    console.warn('[AuthService] 無法讀取員工資料，使用預設值。', err);
  }

  _cachedSessionInfo = {
    uid: user.uid,
    email: user.email,
    role,
    staffId,
    staffName,
    marketId,
  };

  return _cachedSessionInfo;
}
