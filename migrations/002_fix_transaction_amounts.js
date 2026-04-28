/**
 * 遷移腳本 002：修復交易金額
 *
 * 此腳本將：
 * 1. 讀取所有現有交易
 * 2. 使用整數分重新計算所有金額 (subtotalCents, discountCents, totalCents, outstandingCents)
 * 3. 新增缺失欄位 (orderValueCents, amountPaidCents, amountOwingCents)
 * 4. 將修正後的值寫回
 * 5. 將所有變更記錄到 auditLog
 *
 * 修復的問題：
 * - C4: 浮點數貨幣運算誤差
 * - H4: 收據與日結金額不一致 (新增明確的 orderValue / amountPaid / amountOwing 欄位)
 *
 * 執行方式：
 *   node migrations/002_fix_transaction_amounts.js [--dry-run]
 *
 * 需要遷移 001 已執行 (auditLog 集合存在)
 */

import admin from 'firebase-admin';

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
  });
}

const db = admin.firestore();
const DRY_RUN = process.argv.includes('--dry-run');

// ───── 整數分工具函式 ─────
const toCents = (dollars) => Math.round((Number(dollars) || 0) * 100);
const toDollars = (cents) => (Number(cents) || 0) / 100;

function recalculateTransaction(tx) {
  const items = Array.isArray(tx.items) ? tx.items : [];

  // 從 items 重新計算 subtotal
  const subtotalCents = items.reduce(
    (sum, item) => sum + toCents(item.price) * (Number(item.quantity) || 1),
    0
  );

  const discountCents = toCents(tx.discountAmount || 0);
  const creditCents = toCents(tx.usedCredit || 0);
  const depositCents = items.reduce(
    (sum, item) =>
      sum + toCents(item.deposit || 0) * (Number(item.quantity) || 1),
    0
  );

  // 訂單總值（不含未付）
  const orderValueCents = subtotalCents - discountCents;
  // 已付金額 (不含未付餘額)
  const totalAfterCreditCents = orderValueCents - creditCents;
  // 未付餘額
  const outstandingCents = Math.max(0, totalAfterCreditCents - depositCents);
  // 已付金額
  const amountPaidCents = totalAfterCreditCents - outstandingCents;

  return {
    subtotalCents,
    discountCents,
    creditCents,
    depositCents,
    orderValueCents,
    amountPaidCents,
    amountOwingCents: outstandingCents,
    totalCents: amountPaidCents,
    outstandingCents,
    // 維持向後相容欄位
    totalAmount: toDollars(amountPaidCents),
    outstandingBalance: toDollars(outstandingCents),
  };
}

async function run() {
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  遷移 002：修復交易金額 (整數分轉換)');
  if (DRY_RUN) console.log('  模式：DRY RUN (不寫入)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  const txSnapshot = await db.collection('transactions').get();
  console.log(`\n發現 ${txSnapshot.size} 筆交易`);

  let fixed = 0;
  let unchanged = 0;
  let errors = 0;
  let totalDriftCents = 0;

  const batchSize = 100;
  let batch = db.batch();
  let batchCount = 0;

  for (const doc of txSnapshot.docs) {
    try {
      const original = doc.data();
      const recalculated = recalculateTransaction(original);

      // 偵測差異
      const oldTotalCents = toCents(original.totalAmount || 0);
      const driftCents = recalculated.totalCents - oldTotalCents;

      if (Math.abs(driftCents) >= 1 || original.totalCents == null) {
        if (Math.abs(driftCents) > 0) {
          totalDriftCents += Math.abs(driftCents);
          console.log(
            `  ${doc.id}: 舊=${(oldTotalCents / 100).toFixed(2)} 新=${(recalculated.totalCents / 100).toFixed(2)} (差 ${(driftCents / 100).toFixed(4)})`
          );
        }

        if (!DRY_RUN) {
          // 更新交易
          batch.update(doc.ref, recalculated);

          // 寫入稽核
          const auditRef = db.collection('auditLog').doc();
          batch.set(auditRef, {
            action: 'TRANSACTION_AMOUNT_FIXED',
            targetType: 'transaction',
            targetId: doc.id,
            staffId: 'migration_002',
            marketId: original.marketId || 'unknown',
            timestamp: admin.firestore.FieldValue.serverTimestamp(),
            details: {
              before: {
                totalAmount: original.totalAmount,
                outstandingBalance: original.outstandingBalance,
              },
              after: {
                totalCents: recalculated.totalCents,
                outstandingCents: recalculated.outstandingCents,
                orderValueCents: recalculated.orderValueCents,
              },
              driftCents,
            },
          });

          batchCount += 2;

          if (batchCount >= batchSize * 2) {
            await batch.commit();
            batch = db.batch();
            batchCount = 0;
          }
        }

        fixed++;
      } else {
        unchanged++;
      }
    } catch (err) {
      console.error(`  ✗ 處理 ${doc.id} 失敗：${err.message}`);
      errors++;
    }
  }

  if (!DRY_RUN && batchCount > 0) {
    await batch.commit();
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  總計：${txSnapshot.size}`);
  console.log(`  修正：${fixed}`);
  console.log(`  未變動：${unchanged}`);
  console.log(`  失敗：${errors}`);
  console.log(`  總漂移金額：$${(totalDriftCents / 100).toFixed(2)}`);
  if (DRY_RUN) {
    console.log('\n  ⚠ DRY RUN 模式 — 未實際寫入。移除 --dry-run 以執行。');
  } else {
    console.log('\n  ✓ 遷移完成。');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n✗ 遷移失敗：', err);
    process.exit(1);
  });
