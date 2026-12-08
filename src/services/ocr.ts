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
 * Extract amount from SPARSE_TEXT digit-whitelist output (e.g. "4 5 -255.50 708 8 2026...")
 */
function extractSparseAmount(rawText: string): number | null {
  const txt = rawText.replace(/\s+/g, ' ').trim();
  if (!txt) return null;

  // 1. Highest priority: negative payment amount like -255.50, -3.00, -38.36 (WeChat / Alipay)
  const negMatches = txt.matchAll(/(?:^|[\s¥￥])-(\d{1,5}\.\d{1,2})(?![\d.])/g);
  for (const m of negMatches) {
    const val = parseFloat(m[1]);
    if (isPlausibleMealAmount(val)) {
      return Math.round(val * 100) / 100;
    }
  }

  // 2. Currency-prefixed amount like ¥123.20 or ¥38.5
  const yenMatches = txt.matchAll(/[¥￥](\d{1,5}(?:\.\d{1,2})?)(?![\d.])/g);
  for (const m of yenMatches) {
    const val = parseFloat(m[1]);
    if (isPlausibleMealAmount(val)) {
      return Math.round(val * 100) / 100;
    }
  }

  // 3. Fallback to standard parser
  return parseReceiptText(rawText).amount;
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

    // Pass 2: Fast SPARSE_TEXT + digit-whitelist scan on upper-middle amount band
    // Fixes WeChat "全部账单" / "交易详情" where giant bold amounts are skipped by PSM 3
    if (parsed.amount === null) {
      onProgress?.('正在补充识别金额区域...', 68);
      const engWorker = await getEngSparseWorker();
      const { width, height } = await getImageDimensions(blob);

      const upperRect =
        width > 0 && height > 0
          ? {
              left: Math.round(width * 0.1),
              top: Math.round(height * 0.16),
              width: Math.round(width * 0.8),
              height: Math.round(height * 0.36),
            }
          : undefined;

      const { data: upperData } = await engWorker.recognize(
        blob,
        upperRect ? { rectangle: upperRect } : undefined
      );
      const upperText = upperData.text || '';
      let sparseAmount = extractSparseAmount(upperText);

      // Pass 2b: If still not found, check lower band (e.g. bottom-anchored checkout totals)
      let lowerText = '';
      if (sparseAmount === null && width > 0 && height > 0) {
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
    /实付|实收|支付成功|付款金额|交易金额|消费金额|订单金额|合计|总计|应付|小计|金额|已支付/;
  const excludeLineKeywords = /优惠|立减|红包|抵扣|余额|积分|单号|订单号|交易单号|商户单号|电话|手机|卡号/;

  for (const line of lines) {
    const compact = line.replace(/\s+/g, '');
    const isExcluded = excludeLineKeywords.test(compact) && !highPriorityKeywords.test(compact);
    if (isExcluded) continue;

    // 1. Keyword + optional currency/minus symbol + number (handles "实付款29.8", "合计已优惠5元¥123.2")
    if (highPriorityKeywords.test(compact)) {
      const yenAfterKw = compact.match(
        /(?:实付金额|实付款|实付|支付金额|付款金额|交易金额|消费金额|订单金额|合计|总计|应付|小计|金额)[^¥￥]{0,12}[¥￥](\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/
      );
      if (yenAfterKw) {
        const val = parseFloat(yenAfterKw[1].replace(/,/g, ''));
        if (isPlausibleMealAmount(val)) {
          candidates.push({ value: val, score: 108 });
        }
      }

      const m = compact.match(
        /(?:实付金额|实付款|实付|支付金额|付款金额|交易金额|消费金额|订单金额|合计|总计|应付|小计|金额)[^0-9.-]{0,6}[¥￥\-一]?(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/
      );
      if (m) {
        const val = parseFloat(m[1].replace(/,/g, ''));
        if (isPlausibleMealAmount(val)) {
          candidates.push({ value: val, score: 100 });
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
          score: (highPriorityKeywords.test(compact) ? 95 : 85) + (hasDecimal ? 10 : 0),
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
          score: highPriorityKeywords.test(compact) ? 90 : isStandalone ? 88 : 55,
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
  const fullPattern =
    /(20[2-3]\d)\s*[-/.年]\s*(0?[1-9]|1[0-2])\s*[-/.月]\s*(0?[1-9]|[12]\d|3[01])\s*日?/;

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const datePriority = /支付时间|交易时间|付款时间|下单时间|消费时间|开票日期|日期|时间/;

  for (const line of lines) {
    if (!datePriority.test(line)) continue;
    const m = line.match(fullPattern);
    if (m) {
      return formatDateParts(Number(m[1]), Number(m[2]), Number(m[3]));
    }
  }

  const m = text.match(fullPattern);
  if (m) {
    return formatDateParts(Number(m[1]), Number(m[2]), Number(m[3]));
  }

  const mdMatch = text.match(/(0?[1-9]|1[0-2])\s*月\s*(0?[1-9]|[12]\d|3[01])\s*日/);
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
