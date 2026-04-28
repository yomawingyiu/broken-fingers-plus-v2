/**
 * 遷移腳本 001：建立稽核日誌集合
 *
 * 用途：
 * 1. 建立 auditLog Firestore 集合
 * 2. 為現有的 transactions 建立 LEGACY_IMPORT 稽核項目
 * 3. 提示使用者部署 firestore.indexes.json 中的複合索引
 *
 * 執行方式：
 *   node migrations/001_add_audit_log.js
 *
 * 需要：
 *   - Firebase Admin SDK 服務帳號 JSON
 *   - 環境變數 GOOGLE_APPLICATION_CREDENTIALS 指向該檔案
 */

import admin from 'firebase-admin';
import { readFileSync } from 'fs';

// ───── 初始化 Admin SDK ─────
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
  });
}

const db = admin.firestore();

const ACTIONS = {
  LEGACY_IMPORT: 'LEGACY_IMPORT',
  TRANSACTION_CREATED: 'TRANSACTION_CREATED',
};

async function run() {
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  遷移 001：建立稽核日誌集合');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  // 1. 確認 auditLog 集合可寫
  console.log('\n[1/3] 測試 auditLog 集合寫入...');
  try {
    const testRef = db.collection('auditLog').doc('__migration_test__');
    await testRef.set({
      action: 'MIGRATION_TEST',
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
      details: { migration: '001_add_audit_log' },
    });
    await testRef.delete();
    console.log('    ✓ auditLog 集合可正常寫入');
  } catch (err) {
    console.error('    ✗ 寫入失敗：', err.message);
    process.exit(1);
  }

  // 2. 為現有 transactions 建立 LEGACY_IMPORT 稽核項目
  console.log('\n[2/3] 為現有交易建立 LEGACY_IMPORT 稽核項目...');
  const txSnapshot = await db.collection('transactions').get();
  console.log(`    發現 ${txSnapshot.size} 筆交易`);

  const batchSize = 500;
  let processed = 0;
  let batch = db.batch();
  let batchCount = 0;

  for (const doc of txSnapshot.docs) {
    const tx = doc.data();
    const auditRef = db.collection('auditLog').doc();
    batch.set(auditRef, {
      action: ACTIONS.LEGACY_IMPORT,
      targetType: 'transaction',
      targetId: doc.id,
      staffId: tx.staffId || 'unknown',
      marketId: tx.marketId || 'unknown',
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
      details: {
        originalTimestamp: tx.timestamp,
        totalAmount: tx.totalAmount || 0,
        paymentMethod: tx.paymentMethod || 'unknown',
        importedBy: 'migration_001',
      },
    });

    batchCount++;
    processed++;

    if (batchCount >= batchSize) {
      await batch.commit();
      console.log(`    已匯入 ${processed} / ${txSnapshot.size}`);
      batch = db.batch();
      batchCount = 0;
    }
  }

  if (batchCount > 0) {
    await batch.commit();
    console.log(`    已匯入 ${processed} / ${txSnapshot.size}`);
  }

  // 3. 提示部署索引
  console.log('\n[3/3] 部署複合索引提示');
  console.log('    請執行以下指令以部署 auditLog 索引：');
  console.log('    $ firebase deploy --only firestore:indexes');

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  ✓ 遷移完成。共處理 ${processed} 筆交易。`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n✗ 遷移失敗：', err);
    process.exit(1);
  });
