/**
 * 報表服務 (Report Service)
 *
 * 提供 PDF 報表生成功能：
 * - 收據 PDF (generateReceiptPDF)
 * - 日結結算報表 PDF (generateSettlementReportPDF)
 *
 * 使用 jsPDF + html2canvas（與原版相同），
 * 但改以整數分為金額單位，並使用 formatCurrency 格式化。
 */

import { jsPDF } from 'jspdf';
import { formatCurrency } from '../utils/currency.js';

// ==================================================================
// 收據 PDF
// ==================================================================

/**
 * 生成並下載收據 PDF
 *
 * @param {object} transaction - 交易紀錄
 * @param {object} [options]
 * @param {string} [options.storeName='BROKEN FINGERS PLUS']
 * @param {string} [options.marketName]
 * @param {string} [options.staffName]
 * @returns {Promise<void>} 觸發瀏覽器下載
 */
export async function generateReceiptPDF(transaction, options = {}) {
  const {
    storeName = 'BROKEN FINGERS PLUS',
    marketName = '',
    staffName = '',
  } = options;

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, 200], // 熱感應紙寬度
  });

  const pageWidth = 80;
  const margin = 5;
  let y = 10;

  // 標題
  pdf.setFontSize(12);
  pdf.setFont(undefined, 'bold');
  pdf.text(storeName, pageWidth / 2, y, { align: 'center' });
  y += 6;

  if (marketName) {
    pdf.setFontSize(8);
    pdf.setFont(undefined, 'normal');
    pdf.text(marketName, pageWidth / 2, y, { align: 'center' });
    y += 5;
  }

  // 分隔線
  pdf.setLineWidth(0.3);
  pdf.line(margin, y, pageWidth - margin, y);
  y += 4;

  // 交易資訊
  pdf.setFontSize(8);
  pdf.text(`Receipt #: ${transaction.transactionId}`, margin, y);
  y += 4;
  pdf.text(
    `Date: ${new Date(
      transaction.timestamp?.seconds
        ? transaction.timestamp.seconds * 1000
        : transaction.timestamp
    ).toLocaleString('zh-HK')}`,
    margin,
    y
  );
  y += 4;

  if (staffName) {
    pdf.text(`Staff: ${staffName}`, margin, y);
    y += 4;
  }
  if (transaction.customerName) {
    pdf.text(`Customer: ${transaction.customerName}`, margin, y);
    y += 4;
  }

  // 分隔線
  pdf.line(margin, y, pageWidth - margin, y);
  y += 4;

  // 商品明細
  pdf.setFontSize(7);
  pdf.setFont(undefined, 'bold');
  pdf.text('Item', margin, y);
  pdf.text('Qty', 45, y, { align: 'center' });
  pdf.text('Amount', pageWidth - margin, y, { align: 'right' });
  y += 4;
  pdf.setFont(undefined, 'normal');

  for (const item of transaction.items || []) {
    const subtotal = item.subtotal || item.price * item.quantity;
    pdf.text(truncate(item.name || '', 25), margin, y);
    pdf.text(String(item.quantity), 45, y, { align: 'center' });
    pdf.text(formatCurrency(subtotal), pageWidth - margin, y, { align: 'right' });
    y += 4;

    // 防止超出頁面
    if (y > 185) {
      pdf.addPage([80, 200]);
      y = 10;
    }
  }

  // 分隔線
  pdf.line(margin, y, pageWidth - margin, y);
  y += 4;

  // 合計
  pdf.setFontSize(9);
  pdf.setFont(undefined, 'bold');
  pdf.text('Total:', margin, y);
  pdf.text(
    formatCurrency(transaction.totalAmount || transaction.totalCents || 0),
    pageWidth - margin,
    y,
    { align: 'right' }
  );
  y += 5;

  // 付款方式
  pdf.setFontSize(8);
  pdf.setFont(undefined, 'normal');
  pdf.text(`Payment: ${transaction.paymentMethod || '-'}`, margin, y);
  y += 4;

  if (transaction.storeCreditUsed > 0) {
    pdf.text(
      `Store Credit Used: ${formatCurrency(transaction.storeCreditUsed)}`,
      margin,
      y
    );
    y += 4;
  }

  // 底部
  y += 4;
  pdf.setFontSize(7);
  pdf.text('Thank you for your purchase!', pageWidth / 2, y, { align: 'center' });
  y += 4;
  pdf.text(
    `Printed: ${new Date().toLocaleString('zh-HK')}`,
    pageWidth / 2,
    y,
    { align: 'center' }
  );

  // 下載
  pdf.save(`receipt-${transaction.transactionId}.pdf`);
}

// ==================================================================
// 日結結算報表 PDF
// ==================================================================

/**
 * 生成並下載日結結算報表 PDF
 *
 * @param {object} params
 * @param {string} params.marketName - 市集名稱
 * @param {string} params.startTime - 起始時間 (ISO / datetime-local 格式)
 * @param {string} params.endTime - 結束時間
 * @param {object} params.summary - 結算摘要
 * @param {number} params.summary.transactionCount
 * @param {number} params.summary.cashSalesCents
 * @param {number} params.summary.cashRefundCents
 * @param {number} params.summary.electronicSalesCents
 * @param {number} params.summary.electronicRefundCents
 * @param {number} params.summary.openingCents
 * @param {number} params.summary.expectedClosingCents
 * @param {number|null} params.summary.actualCents
 * @param {number|null} params.summary.differenceCents
 * @param {Array<object>} [params.transactions] - 交易明細（選填）
 * @returns {Promise<void>}
 */
export async function generateSettlementReportPDF({
  marketName,
  startTime,
  endTime,
  summary,
  transactions = [],
}) {
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = 210;
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;
  let y = 20;

  // ──── 標題 ────
  pdf.setFontSize(16);
  pdf.setFont(undefined, 'bold');
  pdf.text('Cash Settlement Report', pageWidth / 2, y, { align: 'center' });
  y += 6;
  pdf.setFontSize(10);
  pdf.setFont(undefined, 'normal');
  pdf.text('BROKEN FINGERS PLUS', pageWidth / 2, y, { align: 'center' });
  y += 10;

  // ──── 基本資訊 ────
  pdf.setFontSize(10);
  const infoRows = [
    ['Market', marketName || '-'],
    ['Period', `${formatDateTime(startTime)}  —  ${formatDateTime(endTime)}`],
    ['Transaction Count', String(summary.transactionCount)],
    ['Generated', new Date().toLocaleString('zh-HK')],
  ];

  for (const [label, value] of infoRows) {
    pdf.setFont(undefined, 'bold');
    pdf.text(`${label}:`, margin, y);
    pdf.setFont(undefined, 'normal');
    pdf.text(value, margin + 45, y);
    y += 6;
  }

  y += 4;

  // ──── 金額摘要 ────
  pdf.setFontSize(11);
  pdf.setFont(undefined, 'bold');
  pdf.text('Financial Summary', margin, y);
  y += 6;

  pdf.setFontSize(10);
  const rows = [
    ['Opening Cash', formatCurrency(summary.openingCents)],
    ['Cash Sales (+)', formatCurrency(summary.cashSalesCents)],
    ['Cash Refunds (−)', formatCurrency(summary.cashRefundCents)],
    ['Electronic Sales', formatCurrency(summary.electronicSalesCents)],
    ['Electronic Refunds', formatCurrency(summary.electronicRefundCents || 0)],
    ['', ''],
    ['Expected Closing Cash', formatCurrency(summary.expectedClosingCents)],
    [
      'Actual Closing Cash',
      summary.actualCents != null ? formatCurrency(summary.actualCents) : '—',
    ],
    [
      'Difference',
      summary.differenceCents != null
        ? formatCurrency(summary.differenceCents)
        : '—',
    ],
  ];

  for (const [label, value] of rows) {
    if (!label && !value) {
      // 分隔線
      pdf.setLineWidth(0.3);
      pdf.line(margin, y - 1, margin + contentWidth, y - 1);
      y += 3;
      continue;
    }

    const isSummaryRow = label === 'Expected Closing Cash' ||
      label === 'Actual Closing Cash' ||
      label === 'Difference';

    pdf.setFont(undefined, isSummaryRow ? 'bold' : 'normal');
    pdf.text(label, margin + 5, y);
    pdf.text(value, margin + contentWidth, y, { align: 'right' });
    y += 6;
  }

  // 差額醒目提示
  if (summary.differenceCents != null && summary.differenceCents !== 0) {
    y += 2;
    const diffText =
      summary.differenceCents > 0
        ? `⚠ OVERAGE: ${formatCurrency(summary.differenceCents)}`
        : `⚠ SHORTAGE: ${formatCurrency(Math.abs(summary.differenceCents))}`;

    pdf.setFontSize(11);
    pdf.setFont(undefined, 'bold');
    pdf.setTextColor(summary.differenceCents < 0 ? 200 : 180, summary.differenceCents < 0 ? 0 : 100, 0);
    pdf.text(diffText, pageWidth / 2, y, { align: 'center' });
    pdf.setTextColor(0, 0, 0);
    y += 8;
  }

  // ──── 交易明細（若提供） ────
  if (transactions.length > 0 && transactions.length <= 100) {
    y += 4;

    // 檢查是否需要換頁
    if (y > 250) {
      pdf.addPage();
      y = 20;
    }

    pdf.setFontSize(11);
    pdf.setFont(undefined, 'bold');
    pdf.text('Transaction Detail', margin, y);
    y += 6;

    // 表頭
    pdf.setFontSize(8);
    const colX = [margin, margin + 30, margin + 65, margin + 100, margin + 130, margin + contentWidth];
    const headers = ['ID', 'Time', 'Payment', 'Status', 'Amount'];
    headers.forEach((h, i) => {
      pdf.text(h, colX[i], y, i === headers.length - 1 ? { align: 'right' } : {});
    });
    y += 1;
    pdf.setLineWidth(0.2);
    pdf.line(margin, y, margin + contentWidth, y);
    y += 4;

    pdf.setFont(undefined, 'normal');

    for (const tx of transactions) {
      if (y > 275) {
        pdf.addPage();
        y = 20;
      }

      const ts = tx.timestamp?.seconds
        ? new Date(tx.timestamp.seconds * 1000)
        : new Date(tx.timestamp);

      pdf.text(truncate(tx.transactionId || tx.id || '', 18), colX[0], y);
      pdf.text(ts.toLocaleTimeString('zh-HK', { hour: '2-digit', minute: '2-digit' }), colX[1], y);
      pdf.text(tx.paymentMethod || '-', colX[2], y);
      pdf.text(tx.status || '-', colX[3], y);
      pdf.text(
        formatCurrency(tx.totalCents || tx.totalAmount || 0),
        colX[5],
        y,
        { align: 'right' }
      );
      y += 4;
    }
  }

  // ──── 簽名欄 ────
  y = Math.max(y + 15, 250);
  if (y > 270) {
    pdf.addPage();
    y = 40;
  }

  pdf.setFontSize(9);
  pdf.setFont(undefined, 'normal');
  pdf.text('Prepared by: ___________________', margin, y);
  pdf.text('Approved by: ___________________', margin + 100, y);
  y += 6;
  pdf.text('Date: ___________________', margin, y);
  pdf.text('Date: ___________________', margin + 100, y);

  // 下載
  const filename = `settlement-${marketName || 'report'}-${formatDateFilename(startTime)}.pdf`;
  pdf.save(filename);
}

// ==================================================================
// 工具函式
// ==================================================================

/**
 * 截斷過長文字
 * @param {string} str
 * @param {number} maxLen
 * @returns {string}
 */
function truncate(str, maxLen) {
  return str.length > maxLen ? str.slice(0, maxLen - 1) + '…' : str;
}

/**
 * 格式化日期時間為可讀字串
 * @param {string|number|Date} input
 * @returns {string}
 */
function formatDateTime(input) {
  try {
    return new Date(input).toLocaleString('zh-HK', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(input);
  }
}

/**
 * 格式化日期為檔名安全字串
 * @param {string|number|Date} input
 * @returns {string}
 */
function formatDateFilename(input) {
  try {
    const d = new Date(input);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  } catch {
    return 'unknown';
  }
}
