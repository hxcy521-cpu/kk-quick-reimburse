import { createWorker, type Worker } from 'tesseract.js';
import type { OcrResult } from '../types';

let chiWorkerPromise: Promise<Worker> | null = null;
let engWorkerPromise: Promise<Worker> | null = null;
let progressListener: ((message: string, progress: number) => void) | null = null;

function createLogger() {
  return (m: { status: string; progress?: number }) => {
    if (!progressListener) return;
    const pct = Math.round((m.progress || 0) * 100);
    if (m.status === 'loading tesseract core') {
      progressListener('正在加载 OCR 引擎...', pct);
    } else if (m.status === 'initializing tesseract') {
      progressListener('正在初始化识别引擎...', pct);
    } else if (m.status === 'loading language traineddata') {
      progressListener('首次使用：正在缓存识别模型...', pct);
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

async function getEngWorker(): Promise<Worker> {
  if (!engWorkerPromise) {
    engWorkerPromise = createWorker('eng', 1, {
      logger: createLogger(),
    }).catch((err) => {
      engWorkerPromise = null;
      throw err;
    });
  }
  return engWorkerPromise;
}

/**
 * Convert a Blob into an iOS-Safari-safe PNG Blob (never pass raw HTMLCanvasElement
 * to tesseract.js v6, which can return empty text on WebKit/iOS Safari).
 */
async function createCropBlobForAmount(blob: Blob): Promise<Blob> {
  try {
    const img = await loadImageFromBlob(blob);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return blob;

    // Crop the upper-middle band (15%..62% height) where WeChat/Alipay bold amounts live
    const sy = Math.round(h * 0.14);
    const sh = Math.round(h * 0.52);
    const targetW = Math.min(1200, w);
    const scale = targetW / w;
    const targetH = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return blob;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, sy, w, sh, 0, 0, targetW, targetH);

    // Light dark-mode inversion check
    const imgData = ctx.getImageData(0, 0, targetW, targetH);
    const d = imgData.data;
    let sumLum = 0;
    for (let i = 0; i < d.length; i += 4) {
      sumLum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    }
    if (sumLum / (d.length / 4) < 115) {
      for (let i = 0; i < d.length; i += 4) {
        d[i] = 255 - d[i];
        d[i + 1] = 255 - d[i + 1];
        d[i + 2] = 255 - d[i + 2];
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    return outBlob ?? blob;
  } catch {
    return blob;
  }
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });
}

export async function recognizeReceipt(
  blob: Blob,
  onProgress?: (message: string, progress: number) => void
): Promise<OcrResult> {
  progressListener = onProgress ?? null;
  try {
    // Pass 1: Pass Blob directly (iOS Safari safe!) to chi_sim+eng worker
    const chiWorker = await getChiWorker();
    const { data } = await chiWorker.recognize(blob);
    let rawText = data.text || '';
    let parsed = parseReceiptText(rawText);

    // Pass 2 (Dual-insurance): If amount was not found, run fast eng worker on upper-middle amount band
    if (parsed.amount === null) {
      onProgress?.('正在补充识别金额区域...', 65);
      const cropBlob = await createCropBlobForAmount(blob);
      const engWorker = await getEngWorker();
      const { data: engData } = await engWorker.recognize(cropBlob);
      const engText = engData.text || '';
      const engParsed = parseReceiptText(engText);
      if (engParsed.amount !== null) {
        parsed = {
          amount: engParsed.amount,
          date: parsed.date ?? engParsed.date,
        };
      }
      if (engText.trim()) {
        rawText = rawText.trim()
          ? `${rawText}\n--- 补充金额区 ---\n${engText}`
          : engText;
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
  // Normalize full-width digits, dashes, and punctuation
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

    // 1. Keyword + optional currency/minus symbol + number
    if (highPriorityKeywords.test(compact)) {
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

    // 2. Currency symbol ¥ / ￥ or leading minus / Chinese '一' on payment screenshots (e.g., -125.00, ¥38.50)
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

    // 3. Standalone decimal numbers (XX.XX) — very common in WeChat/Alipay bold center amount
    const decimalMatches = compact.matchAll(/(?<![\d.])(\d{1,5}\.\d{2})(?![\d.])/g);
    for (const m of decimalMatches) {
      const val = parseFloat(m[1]);
      if (isPlausibleMealAmount(val)) {
        // Standalone line containing basically just the amount gets a strong boost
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
