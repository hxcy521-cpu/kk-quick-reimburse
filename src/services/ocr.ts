import { createWorker, type Worker } from 'tesseract.js';
import type { OcrResult } from '../types';

let workerPromise: Promise<Worker> | null = null;
let progressListener: ((message: string, progress: number) => void) | null = null;

async function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = createWorker(['chi_sim', 'eng'], 1, {
      logger: (m) => {
        if (!progressListener) return;
        const pct = Math.round((m.progress || 0) * 100);
        if (m.status === 'loading tesseract core') {
          progressListener('正在加载 OCR 引擎...', pct);
        } else if (m.status === 'initializing tesseract') {
          progressListener('正在初始化识别引擎...', pct);
        } else if (m.status === 'loading language traineddata') {
          progressListener('首次使用：正在缓存中文识别模型...', pct);
        } else if (m.status === 'recognizing text') {
          progressListener('正在识别图片文字...', pct);
        }
      },
    }).catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

/**
 * Create a lightweight preprocessed canvas strictly for OCR accuracy.
 * Does NOT mutate or compress the original Blob kept for Excel export.
 */
async function preprocessForOcr(blob: Blob): Promise<HTMLCanvasElement | Blob> {
  try {
    const bitmap = await createImageBitmap(blob);
    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return blob;
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();

    // Gentle grayscale + contrast boost for receipts and dark-mode screenshots
    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;
    let totalLum = 0;
    for (let i = 0; i < data.length; i += 4) {
      totalLum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    const avgLum = totalLum / (data.length / 4);
    const isDarkMode = avgLum < 110;

    const contrast = 1.25;
    for (let i = 0; i < data.length; i += 4) {
      let gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (isDarkMode) {
        gray = 255 - gray;
      }
      gray = (gray - 128) * contrast + 128;
      gray = Math.max(0, Math.min(255, gray));
      data[i] = gray;
      data[i + 1] = gray;
      data[i + 2] = gray;
    }
    ctx.putImageData(imageData, 0, 0);
    return canvas;
  } catch {
    return blob;
  }
}

export async function recognizeReceipt(
  blob: Blob,
  onProgress?: (message: string, progress: number) => void
): Promise<OcrResult> {
  progressListener = onProgress ?? null;
  try {
    const worker = await getWorker();
    const input = await preprocessForOcr(blob);
    const { data } = await worker.recognize(input);
    const rawText = data.text || '';
    const parsed = parseReceiptText(rawText);
    return {
      ...parsed,
      rawText,
    };
  } finally {
    progressListener = null;
  }
}

export function parseReceiptText(rawText: string): { amount: number | null; date: string | null } {
  // Normalize full-width digits and punctuation
  const normalized = rawText
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[，,]/g, ',')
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
    /实付|实收|支付成功|付款金额|交易金额|消费金额|订单金额|合计|总计|应付|小计|金额|支付金额|已支付/;
  const excludeLineKeywords = /优惠|立减|红包|抵扣|余额|积分|单号|订单号|交易单号|商户单号|电话|手机|卡号/;

  for (const line of lines) {
    const compact = line.replace(/\s+/g, '');
    const isExcluded = excludeLineKeywords.test(compact) && !highPriorityKeywords.test(compact);
    if (isExcluded) continue;

    // 1. Keyword + optional currency symbol + number
    if (highPriorityKeywords.test(compact)) {
      const m = compact.match(/(?:实付金额|实付款|实付|支付金额|付款金额|交易金额|消费金额|订单金额|合计|总计|应付|小计|金额)[^0-9.-]{0,6}[¥￥\-]?(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/);
      if (m) {
        const val = parseFloat(m[1].replace(/,/g, ''));
        if (isPlausibleMealAmount(val)) {
          candidates.push({ value: val, score: 100 });
        }
      }
    }

    // 2. Currency symbol ¥ / ￥ or leading minus on payment screenshots (e.g., -38.50 or ¥38.50)
    const currencyMatches = compact.matchAll(/(?:[¥￥]|(?<![\d])-)(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/g);
    for (const m of currencyMatches) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (isPlausibleMealAmount(val)) {
        const hasDecimal = m[1].includes('.');
        candidates.push({
          value: val,
          score: (highPriorityKeywords.test(compact) ? 95 : 80) + (hasDecimal ? 8 : 0),
        });
      }
    }

    // 3. Standalone decimal numbers (XX.XX) — very common in WeChat/Alipay bold center amount
    const decimalMatches = compact.matchAll(/(?<![\d.])(\d{1,5}\.\d{2})(?![\d.])/g);
    for (const m of decimalMatches) {
      const val = parseFloat(m[1]);
      if (isPlausibleMealAmount(val)) {
        candidates.push({
          value: val,
          score: highPriorityKeywords.test(compact) ? 90 : 55,
        });
      }
    }
  }

  if (candidates.length === 0) return null;

  // Sort by highest score, then prefer larger amount on tie (e.g., total vs single item)
  candidates.sort((a, b) => b.score - a.score || b.value - a.value);
  return Math.round(candidates[0].value * 100) / 100;
}

function isPlausibleMealAmount(val: number): boolean {
  if (!Number.isFinite(val)) return false;
  if (val <= 0 || val > 50000) return false;
  // Filter out common years accidentally matched without decimals
  if (Number.isInteger(val) && val >= 2020 && val <= 2035) return false;
  return true;
}

function extractDate(text: string): string | null {
  // 1. Full YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD / YYYY年MM月DD日
  const fullPatterns = [
    /(20[2-3]\d)\s*[-/.年]\s*(0?[1-9]|1[0-2])\s*[-/.月]\s*(0?[1-9]|[12]\d|3[01])\s*日?/,
  ];

  // Prefer lines with date keywords like 支付时间 / 交易时间 / 下单时间 / 日期
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const datePriority = /支付时间|交易时间|付款时间|下单时间|消费时间|开票日期|日期|时间/;

  for (const line of lines) {
    if (!datePriority.test(line)) continue;
    for (const pat of fullPatterns) {
      const m = line.match(pat);
      if (m) {
        return formatDateParts(Number(m[1]), Number(m[2]), Number(m[3]));
      }
    }
  }

  for (const pat of fullPatterns) {
    const m = text.match(pat);
    if (m) {
      return formatDateParts(Number(m[1]), Number(m[2]), Number(m[3]));
    }
  }

  // 2. Fallback MM月DD日 (assume current year)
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
