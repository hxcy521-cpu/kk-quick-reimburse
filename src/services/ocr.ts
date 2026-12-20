import { createWorker, PSM, type Worker } from 'tesseract.js';
import type { OcrResult } from '../types';

let chiWorkerPromise: Promise<Worker> | null = null;
let engWorkerPromise: Promise<Worker> | null = null;
let progressListener: ((message: string, progress: number) => void) | null = null;

function createLogger() {
  return (m: { status: string; progress?: number }) => {
    if (!progressListener) return;
    const pct = Math.round((m.progress || 0) * 100);
    if (m.status === 'loading tesseract core') {
      progressListener('正在准备识图功能...', pct);
    } else if (m.status === 'initializing tesseract') {
      progressListener('正在准备识图功能...', pct);
    } else if (m.status === 'loading language traineddata') {
      progressListener('首次使用，正在加载识图组件...', pct);
    } else if (m.status === 'recognizing text') {
      progressListener('正在识别金额与日期...', pct);
    }
  };
}

async function getChiWorker(): Promise<Worker> {
  if (!chiWorkerPromise) {
    chiWorkerPromise = createWorker(['chi_sim', 'eng'], 1, {
      logger: createLogger(),
    }).catch((err) => {
      chiWorkerPromise = null;
      throw err;
    });
  }
  return chiWorkerPromise;
}

async function getEngSparseWorker(): Promise<Worker> {
  if (!engWorkerPromise) {
    engWorkerPromise = (async () => {
      const worker = await createWorker('eng', 1, {
        logger: createLogger(),
      });
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SPARSE_TEXT,
        tessedit_char_whitelist: '0123456789.-¥￥',
      });
      return worker;
    })().catch((err) => {
      engWorkerPromise = null;
      throw err;
    });
  }
  return engWorkerPromise;
}

/**
 * Detect whether the OCR text comes from a WeChat Pay / Alipay bill detail screen
 * where the authoritative final RMB paid amount is the large centered `-XXX.XX` near the top.
 */
export function isPaymentBillDetail(rawText: string): boolean {
  const compact = rawText.replace(/\s+/g, '');
  const signals = [
    /当前状态/,
    /支付成功/,
    /交易成功/,
    /账单详情/,
    /全部账单/,
    /账单服务/,
    /账单管理/,
    /交易详情/,
    /付款方式/,
    /支付方式/,
    /交易单号/,
    /收单机构/,
    /本服务由财付通提供/,
  ];
  let hits = 0;
  for (const pat of signals) {
    if (pat.test(compact)) hits++;
  }
  return hits >= 2;
}

/**
 * Extract amount from SPARSE_TEXT digit-whitelist output (e.g. "4 5 -255.50 708 8 2026...")
 */
export function extractSparseAmount(rawText: string): number | null {
  const txt = rawText.replace(/\s+/g, ' ').trim();
  if (!txt) return null;

  // 1. Highest priority: negative payment amount like -885.00, -72.30, -95.35, -218.01, -192.65, -1,280.50
  // Collect all plausible negative decimals; prefer the first substantial one (>= 1)
  // so a tiny discount like "-0.10" below the hero amount never overrides the main paid amount.
  const negValues: number[] = [];
  const negMatches = txt.matchAll(/(?:^|[\s¥￥])-(\d{1,3}(?:,\d{3})*\.\d{1,2}|\d{1,5}\.\d{1,2})(?![\d.])/g);
  for (const m of negMatches) {
    const val = parseFloat(m[1].replace(/,/g, ''));
    if (isPlausibleMealAmount(val)) {
      negValues.push(Math.round(val * 100) / 100);
    }
  }
  if (negValues.length > 0) {
    const substantial = negValues.find((v) => v >= 1);
    return substantial ?? negValues[0];
  }

  // 2. Currency-prefixed amount like ¥123.20 or ¥38.5
  const yenMatches = txt.matchAll(/[¥￥](\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d{1,5}(?:\.\d{1,2})?)(?![\d.])/g);
  for (const m of yenMatches) {
    const val = parseFloat(m[1].replace(/,/g, ''));
    if (isPlausibleMealAmount(val)) {
      return Math.round(val * 100) / 100;
    }
  }

  // 2.5 Standalone centered decimal line (when WeChat Pay thick minus sign is dropped)
  // Strictly requires 2 decimal places so stray integer noise (like "242") is NEVER accepted.
  for (const line of rawText.split(/\r?\n/)) {
    const m = line.trim().match(/^-?(\d{1,3}(?:,\d{3})*\.\d{2}|\d{1,5}\.\d{2})$/);
    if (m) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (isPlausibleMealAmount(val)) {
        return Math.round(val * 100) / 100;
      }
    }
  }

  // Do NOT fall back to loose integer parsing on sparse whitelist noise
  return null;
}

export async function recognizeReceipt(
  blob: Blob,
  onProgress?: (message: string, progress: number) => void
): Promise<OcrResult> {
  progressListener = onProgress ?? null;
  try {
    // Pass 1: Full-image chi_sim+eng directly on Blob (iOS Safari safe)
    const chiWorker = await getChiWorker();
    const { data } = await chiWorker.recognize(blob);
    let rawText = data.text || '';
    let parsed = parseReceiptText(rawText);

    const isBillDetail = isPaymentBillDetail(rawText);

    // Pass 2: Run fast SPARSE_TEXT + digit-whitelist scan on the hero amount band
    // ALWAYS run for WeChat/Alipay bill details (even if Pass 1 matched a secondary number
    // like foreign currency "标价 112.00港币" or pre-discount "订单金额 192.75元")!
    if (parsed.amount === null || isBillDetail) {
      onProgress?.('正在精准核对实付金额...', 68);
      const engWorker = await getEngSparseWorker();
      const { width, height } = await getImageDimensions(blob);

      // Cover 14%..54% height so both standard WeChat/Alipay bills (26%..34%)
      // AND WeChat "服务 · 交易详情" with top mini-program cards (45%..49%) are captured.
      // Substantial-amount priority in extractSparseAmount still ignores lower "-0.10" discounts.
      const upperRect =
        width > 0 && height > 0
          ? {
              left: Math.round(width * 0.1),
              top: Math.round(height * 0.14),
              width: Math.round(width * 0.8),
              height: Math.round(height * 0.4),
            }
          : undefined;

      const { data: upperData } = await engWorker.recognize(
        blob,
        upperRect ? { rectangle: upperRect } : undefined
      );
      const upperText = upperData.text || '';
      let sparseAmount = extractSparseAmount(upperText);

      // Pass 2b: If still not found and not already matched, check lower band (bottom totals)
      let lowerText = '';
      if (sparseAmount === null && parsed.amount === null && width > 0 && height > 0) {
        onProgress?.('正在补充识别底部金额...', 85);
        const lowerRect = {
          left: Math.round(width * 0.05),
          top: Math.round(height * 0.5),
          width: Math.round(width * 0.9),
          height: Math.round(height * 0.44),
        };
        const { data: lowerData } = await engWorker.recognize(blob, { rectangle: lowerRect });
        lowerText = lowerData.text || '';
        sparseAmount = extractSparseAmount(lowerText);
      }

      if (sparseAmount !== null) {
        parsed = {
          amount: sparseAmount,
          date: parsed.date,
        };
      }

      const extraText = [upperText.trim(), lowerText.trim()].filter(Boolean).join('\n');
      if (extraText) {
        rawText = rawText.trim() ? `${rawText}\n--- 补充金额区 ---\n${extraText}` : extraText;
      }
    }

    return {
      ...parsed,
      rawText,
    };
  } finally {
    progressListener = null;
  }
}

export function parseReceiptText(rawText: string): { amount: number | null; date: string | null } {
  const normalized = rawText
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[−–—﹣－~]/g, '-')
    .replace(/[，]/g, ',')
    .replace(/[：]/g, ':')
    .replace(/[．。]/g, '.');

  const amount = extractAmount(normalized);
  const date = extractDate(normalized);
  return { amount, date };
}

function extractAmount(text: string): number | null {
  const candidates: Array<{ value: number; score: number }> = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const highPriorityKeywords =
    /实付|实收|支付成功|付款金额|交易金额|消费金额|价税合计|合计|总计|应付|小计|已支付/;
  const secondaryKeywords = /订单金额|金额/;
  // Explicitly exclude foreign currency lines, exchange rates, list prices, discounts, and IDs
  const excludeLineKeywords =
    /标价|原价|港币|HKD|美元|USD|日元|JPY|英镑|GBP|欧元|EUR|汇率|节省|优惠|立减|红包|抵扣|余额|积分|单号|订单号|交易单号|商户单号|电话|手机|卡号/;

  for (const line of lines) {
    const compact = line.replace(/\s+/g, '');
    const hasHighKw = highPriorityKeywords.test(compact);
    const hasSecondaryKw = secondaryKeywords.test(compact);
    const isExcluded = excludeLineKeywords.test(compact) && !hasHighKw;
    if (isExcluded) continue;

    // 1. Keyword + optional currency/minus symbol + number (handles "实付款29.8", "合计已优惠5元¥123.2")
    if (hasHighKw || hasSecondaryKw) {
      const yenAfterKw = compact.match(
        /(?:实付金额|实付款|实付|支付金额|付款金额|交易金额|消费金额|价税合计|订单金额|合计|总计|应付|小计|金额)[^¥￥]{0,14}[¥￥](\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d{1,6}(?:\.\d{1,2})?)/
      );
      if (yenAfterKw) {
        const val = parseFloat(yenAfterKw[1].replace(/,/g, ''));
        if (isPlausibleMealAmount(val)) {
          candidates.push({ value: val, score: hasHighKw ? 108 : 82 });
        }
      }

      const m = compact.match(
        /(?:实付金额|实付款|实付|支付金额|付款金额|交易金额|消费金额|订单金额|合计|总计|应付|小计|金额)[^0-9.-]{0,6}[¥￥\-一]?(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/
      );
      if (m) {
        const val = parseFloat(m[1].replace(/,/g, ''));
        if (isPlausibleMealAmount(val)) {
          candidates.push({ value: val, score: hasHighKw ? 100 : 75 });
        }
      }
    }

    // 2. Currency symbol ¥ / ￥ or leading minus / Chinese '一' on payment screenshots
    const currencyMatches = compact.matchAll(
      /(?:[¥￥]|(?<![\d])[-一])(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/g
    );
    for (const m of currencyMatches) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (isPlausibleMealAmount(val)) {
        const hasDecimal = m[1].includes('.');
        candidates.push({
          value: val,
          score: (hasHighKw ? 95 : 85) + (hasDecimal ? 10 : 0),
        });
      }
    }

    // 3. Standalone decimal numbers (XX.XX)
    const decimalMatches = compact.matchAll(/(?<![\d.])(\d{1,5}\.\d{2})(?![\d.])/g);
    for (const m of decimalMatches) {
      const val = parseFloat(m[1]);
      if (isPlausibleMealAmount(val)) {
        const isStandalone = /^[-¥￥一]?\d{1,5}\.\d{2}元?$/.test(compact);
        candidates.push({
          value: val,
          score: hasHighKw ? 90 : isStandalone ? 88 : 55,
        });
      }
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.score - a.score || b.value - a.value);
  return Math.round(candidates[0].value * 100) / 100;
}

function isPlausibleMealAmount(val: number): boolean {
  if (!Number.isFinite(val)) return false;
  if (val <= 0 || val > 50000) return false;
  if (Number.isInteger(val) && val >= 2020 && val <= 2035) return false;
  return true;
}

function extractDate(text: string): string | null {
  // CRITICAL: Put two-digit month (10-12) and two-digit day (10-31) BEFORE single-digit
  // alternatives + negative lookahead (?!\d), so "2026年10月24日" NEVER truncates to "10月2日"!
  const fullPattern =
    /(20[2-3]\d)\s*[-/.年]\s*(1[0-2]|0?[1-9])\s*[-/.月]\s*(3[01]|[12]\d|0?[1-9])(?!\d)\s*日?/;

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const datePriority = /支付时间|交易时间|付款时间|下单时间|消费时间|开票日期|日期|时间/;

  // 1. Prefer lines with explicit payment/order time keywords
  for (const line of lines) {
    const compact = line.replace(/\s+/g, '');
    if (!datePriority.test(compact)) continue;
    const m = line.match(fullPattern);
    if (m) {
      return formatDateParts(Number(m[1]), Number(m[2]), Number(m[3]));
    }
  }

  // 2. Any full YYYY-MM-DD / YYYY年MM月DD日 anywhere in text
  const m = text.match(fullPattern);
  if (m) {
    return formatDateParts(Number(m[1]), Number(m[2]), Number(m[3]));
  }

  // 3. Cross-fallback: extract YYYYMMDD embedded inside WeChat/Alipay transaction/merchant order IDs
  const orderDateMatch = text.match(
    /(?:单号|订单号)[^\n]{0,30}?(20[2-3]\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])/
  );
  if (orderDateMatch) {
    return formatDateParts(
      Number(orderDateMatch[1]),
      Number(orderDateMatch[2]),
      Number(orderDateMatch[3])
    );
  }

  // 4. Fallback MM月DD日 (assume current year)
  const mdMatch = text.match(/(1[0-2]|0?[1-9])\s*月\s*(3[01]|[12]\d|0?[1-9])(?!\d)\s*日/);
  if (mdMatch) {
    const year = new Date().getFullYear();
    return formatDateParts(year, Number(mdMatch[1]), Number(mdMatch[2]));
  }

  return null;
}

function formatDateParts(year: number, month: number, day: number): string | null {
  if (year < 2020 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

export async function getImageDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(blob);
    const result = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return result;
  } catch {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
        URL.revokeObjectURL(url);
      };
      img.onerror = () => {
        resolve({ width: 0, height: 0 });
        URL.revokeObjectURL(url);
      };
      img.src = url;
    });
  }
}

export function formatDateFromTimestamp(ts: number): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}
