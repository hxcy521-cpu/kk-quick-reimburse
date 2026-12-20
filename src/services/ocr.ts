import { createWorker, PSM, type Worker } from 'tesseract.js';
import type { OcrResult } from '../types';

export type ReceiptPlatform =
  | 'wechat_bill'
  | 'alipay_bill'
  | 'bank_unionpay'
  | 'food_delivery'
  | 'travel_taxi'
  | 'ecommerce'
  | 'e_invoice'
  | 'generic';

let chiWorkerPromise: Promise<Worker> | null = null;
let engWorkerPromise: Promise<Worker> | null = null;
let progressListener: ((message: string, progress: number) => void) | null = null;

function createLogger() {
  return (m: { status: string; progress?: number }) => {
    if (!progressListener) return;
    const pct = Math.round((m.progress || 0) * 100);
    if (m.status === 'loading tesseract core' || m.status === 'initializing tesseract') {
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
        tessedit_char_whitelist: '0123456789.,-¥￥',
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
 * Classify which mainstream App / receipt layout the OCR text belongs to
 * so each platform can use its dedicated extraction & filtering rules without cross-interference.
 */
export function detectReceiptPlatform(rawText: string): ReceiptPlatform {
  const c = rawText.replace(/\s+/g, '');

  // 1. E-invoice (数电票 / 增值税电子普通发票)
  if (/电子发票|数电票|价税合计|开票日期|纳税人识别号|增值税/.test(c)) {
    return 'e_invoice';
  }

  // 2. WeChat Pay bill detail / transaction detail (Simplified + Traditional Chinese)
  const wechatSignals = [
    /本服务由财付通提供|本服務由財付通提供/,
    /全部账单|全部賬單/,
    /账单服务|賬單服務/,
    /收单机构|收單機構/,
    /商户全称|商戶全稱/,
    /交易详情|交易詳情/,
    /发起群收款|發起群收款/,
    /当前状态|當前狀態/,
    /支付成功/,
  ].filter((p) => p.test(c)).length;
  if (wechatSignals >= 2) {
    return 'wechat_bill';
  }

  // 3. Alipay bill detail (Simplified + Traditional Chinese)
  const alipaySignals = [
    /账单详情|賬單詳情/,
    /账单管理|賬單管理/,
    /我的消费图鉴|我的消費圖鑑/,
    /查看扣款顺序|查看扣款順序/,
    /交易成功/,
    /超优汇率|超優匯率/,
    /付款方式/,
    /花呗|花唄/,
  ].filter((p) => p.test(c)).length;
  if (alipaySignals >= 2) {
    return 'alipay_bill';
  }

  // 4. UnionPay / Mobile Banking transaction detail
  if (
    /云闪付|交易明细|动账通知|可用余额|账户余额|借记卡|储蓄卡|流水号|记账日期/.test(c) &&
    /交易金额|交易时间|支出|消费|人民币|余额/.test(c)
  ) {
    return 'bank_unionpay';
  }

  // 5. Ride-hailing & Travel (滴滴 / 高德打车 / 12306)
  if (/滴滴|高德打车|曹操出行|花小猪|行程详情|上车时间|下车时间|快车|专车|网约车|12306/.test(c)) {
    return 'travel_taxi';
  }

  // 6. Food delivery & dining mini-programs (美团外卖 / 饿了么 / 大众点评)
  if (/美团|饿了么|大众点评|打包费|配送费|美团快送|准时宝|餐具数量|再来一单|到店自取/.test(c)) {
    return 'food_delivery';
  }

  // 7. E-commerce orders (淘宝 / 京东 / 拼多多)
  if (/淘宝|天猫|京东|拼多多|延长收货|查看物流|商品总价|申请售后|交易快照/.test(c)) {
    return 'ecommerce';
  }

  return 'generic';
}

export function isHeroBillPlatform(platform: ReceiptPlatform): boolean {
  return (
    platform === 'wechat_bill' ||
    platform === 'alipay_bill' ||
    platform === 'bank_unionpay'
  );
}

/**
 * Detect dark-mode screenshot (black background + white text) and invert it
 * into a clean white-background PNG Blob for fallback recognition.
 */
async function invertIfDarkMode(blob: Blob): Promise<Blob | null> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const el = new Image();
      el.onload = () => {
        URL.revokeObjectURL(url);
        resolve(el);
      };
      el.onerror = (e) => {
        URL.revokeObjectURL(url);
        reject(e);
      };
      el.src = url;
    });
    const maxW = Math.min(1200, img.naturalWidth || 0);
    if (!maxW || !img.naturalHeight) return null;
    const scale = maxW / img.naturalWidth;
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    let sumLum = 0;
    for (let i = 0; i < d.length; i += 4) {
      sumLum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    }
    const avgLum = sumLum / (d.length / 4);
    if (avgLum >= 115) return null; // Already light mode

    for (let i = 0; i < d.length; i += 4) {
      d[i] = 255 - d[i];
      d[i + 1] = 255 - d[i + 1];
      d[i + 2] = 255 - d[i + 2];
    }
    ctx.putImageData(imgData, 0, 0);

    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
  } catch {
    return null;
  }
}

/**
 * Parse Chinese uppercase invoice amount (e.g. "壹佰贰拾伍元整" -> 125, "叁拾捌元伍角" -> 38.5)
 * Used as a cross-check / fallback for e-invoices (数电发票 / 电子普票).
 */
export function parseChineseUppercaseAmount(text: string): number | null {
  const m = text.match(/([零壹贰叁肆伍陆柒捌玖拾佰仟万亿两]+元(?:[零壹贰叁肆伍陆柒捌玖角分整正]+)?)/);
  if (!m) return null;
  const s = m[1];
  const digitMap: Record<string, number> = {
    零: 0, 壹: 1, 贰: 2, 两: 2, 叁: 3, 肆: 4, 伍: 5, 陆: 6, 柒: 7, 捌: 8, 玖: 9,
  };
  const unitMap: Record<string, number> = { 拾: 10, 佰: 100, 仟: 1000, 万: 10000 };

  const [intPart, decPart = ''] = s.split('元');
  let total = 0;
  let section = 0;
  let num = 0;
  for (const ch of intPart) {
    if (ch in digitMap) {
      num = digitMap[ch];
    } else if (ch in unitMap) {
      const unit = unitMap[ch];
      if (unit === 10000) {
        section = (section + num) * 10000;
        total += section;
        section = 0;
      } else {
        section += (num === 0 && ch === '拾' ? 1 : num) * unit;
      }
      num = 0;
    }
  }
  total += section + num;

  let cents = 0;
  const jiao = decPart.match(/([壹贰叁肆伍陆柒捌玖])角/);
  const fen = decPart.match(/([壹贰叁肆伍陆柒捌玖])分/);
  if (jiao) cents += digitMap[jiao[1]] * 10;
  if (fen) cents += digitMap[fen[1]];

  const val = Math.round((total + cents / 100) * 100) / 100;
  return isPlausibleMealAmount(val) ? val : null;
}

/**
 * Extract amount from SPARSE_TEXT digit-whitelist output.
 * Strictly avoids mistaking stray integer noise (like "242") for an amount.
 */
export function extractSparseAmount(rawText: string): number | null {
  const txt = rawText.replace(/\s+/g, ' ').trim();
  if (!txt) return null;

  // 1. Negative payment amount like -885.00, -72.30, -95.35, -218.01, -192.65, -1,280.50
  const negValues: number[] = [];
  const negMatches = txt.matchAll(
    /(?:^|[\s¥￥])-(\d{1,3}(?:,\d{3})*\.\d{1,2}|\d{1,5}\.\d{1,2})(?![\d.])/g
  );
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
  const yenMatches = txt.matchAll(
    /[¥￥](\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d{1,5}(?:\.\d{1,2})?)(?![\d.])/g
  );
  for (const m of yenMatches) {
    const val = parseFloat(m[1].replace(/,/g, ''));
    if (isPlausibleMealAmount(val)) {
      return Math.round(val * 100) / 100;
    }
  }

  // 3. Standalone centered decimal line (when thick minus sign is dropped on WeChat Pay)
  for (const line of rawText.split(/\r?\n/)) {
    const m = line.trim().match(/^-?(\d{1,3}(?:,\d{3})*\.\d{2}|\d{1,5}\.\d{2})$/);
    if (m) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (isPlausibleMealAmount(val)) {
        return Math.round(val * 100) / 100;
      }
    }
  }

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
    let workingBlob: Blob = blob;

    // Dark-mode fallback: if very little text was detected and image is dark, invert and re-run Pass 1
    if (rawText.replace(/\s+/g, '').length < 15) {
      const inverted = await invertIfDarkMode(blob);
      if (inverted) {
        onProgress?.('检测到深色截图，正在优化识别...', 45);
        const { data: darkData } = await chiWorker.recognize(inverted);
        if ((darkData.text || '').replace(/\s+/g, '').length > rawText.replace(/\s+/g, '').length) {
          rawText = darkData.text || '';
          workingBlob = inverted;
        }
      }
    }

    const platform = detectReceiptPlatform(rawText);
    let parsed = parseReceiptText(rawText, platform);
    const heroBill = isHeroBillPlatform(platform);

    // Pass 2: Dedicated SPARSE_TEXT + digit-whitelist scan
    // - ALWAYS run for WeChat / Alipay / Bank bill details (14%..54% hero amount band)
    // - Run for other platforms if Pass 1 did not find an amount
    if (parsed.amount === null || heroBill) {
      onProgress?.('正在精准核对实付金额...', 70);
      const engWorker = await getEngSparseWorker();
      const { width, height } = await getImageDimensions(workingBlob);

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
        workingBlob,
        upperRect ? { rectangle: upperRect } : undefined
      );
      const upperText = upperData.text || '';
      let sparseAmount = extractSparseAmount(upperText);

      // Pass 2b: Lower band scan for bottom-anchored totals (delivery / mini-program / e-invoice)
      let lowerText = '';
      if (sparseAmount === null && parsed.amount === null && width > 0 && height > 0) {
        onProgress?.('正在补充识别底部金额...', 86);
        const lowerRect = {
          left: Math.round(width * 0.05),
          top: Math.round(height * 0.5),
          width: Math.round(width * 0.9),
          height: Math.round(height * 0.44),
        };
        const { data: lowerData } = await engWorker.recognize(workingBlob, {
          rectangle: lowerRect,
        });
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

export function parseReceiptText(
  rawText: string,
  platformOverride?: ReceiptPlatform
): { amount: number | null; date: string | null } {
  const normalized = rawText
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[−–—﹣－~]/g, '-')
    .replace(/[，]/g, ',')
    .replace(/[：]/g, ':')
    .replace(/[．。]/g, '.');

  const platform = platformOverride ?? detectReceiptPlatform(normalized);
  const amount = extractAmount(normalized, platform);
  const date = extractDate(normalized, platform);
  return { amount, date };
}

function extractAmount(text: string, platform: ReceiptPlatform): number | null {
  const candidates: Array<{ value: number; score: number }> = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // Special strategy for E-Invoices: prioritize 价税合计(小写) and uppercase Chinese amount
  if (platform === 'e_invoice') {
    const compactAll = text.replace(/\s+/g, '');
    const lowerMatch = compactAll.match(
      /(?:价税合计[^0-9¥￥Yy]{0,10}(?:小写)?[^0-9¥￥Yy]{0,6}|小写\))[¥￥Yy]?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d{1,6}(?:\.\d{1,2})?)/
    );
    if (lowerMatch) {
      const val = parseFloat(lowerMatch[1].replace(/,/g, ''));
      if (isPlausibleMealAmount(val)) {
        return Math.round(val * 100) / 100;
      }
    }
    const upperVal = parseChineseUppercaseAmount(compactAll);
    if (upperVal !== null) {
      return upperVal;
    }
  }

  const highPriorityKeywords =
    platform === 'ecommerce'
      ? /实付款|實付款|实付金额|實付金額|实付|實付|实际支付|實際支付|已支付/
      : /实付金额|實付金額|实付款|實付款|实付|實付|实际支付|實際支付|实收|支付成功|付款金额|付款金額|交易金额|交易金額|消费金额|消費金額|价税合计|價稅合計|合计|合計|总计|總計|应付|應付|小计|小計|已支付/;

  const secondaryKeywords = /订单金额|訂單金額|商品总价|商品總價|金额|金額/;

  // Platform-aware exclusions: never mistake HK/Macau/foreign prices (HKD/MOP/USD/etc.),
  // exchange rates, balances, discounts, fees, mileage, or IDs for paid RMB
  const excludeLineKeywords =
    platform === 'food_delivery'
      ? /标价|標價|原价|原價|打包费|配送费|已优惠|已優惠|满减|立减|红包|抵扣|余额|积分|单号|订单号|电话|手机|卡号|起送/
      : platform === 'travel_taxi'
        ? /公里|km|分钟|优惠券|立减|红包|抵扣|余额|积分|单号|订单号|车牌|电话|手机/
        : /标价|標價|原价|原價|港币|港幣|港元|HKD|HK\$|澳门币|澳門幣|澳门元|澳門元|葡币|葡幣|MOP|台币|新台幣|TWD|美元|USD|日元|JPY|英镑|GBP|欧元|EUR|新加坡元|SGD|韩元|KRW|泰铢|THB|汇率|匯率|节省|節省|优惠|優惠|立减|立減|红包|紅包|抵扣|可用余额|账户余额|余额|餘額|积分|单号|單號|订单号|交易单号|商户单号|流水号|电话|手机|卡号/;

  for (const line of lines) {
    const compact = line.replace(/\s+/g, '');
    const hasHighKw = highPriorityKeywords.test(compact);
    const hasSecondaryKw = secondaryKeywords.test(compact);
    const isExcluded = excludeLineKeywords.test(compact) && !hasHighKw;
    if (isExcluded) continue;

    // 1. Keyword + currency (handles "实付款29.8", "合计已优惠5元¥123.2", "实付Y38.50")
    if (hasHighKw || hasSecondaryKw) {
      const yenAfterKw = compact.match(
        /(?:实付金额|实付款|实付|实际支付|支付金额|付款金额|交易金额|消费金额|价税合计|订单金额|商品总价|合计|总计|应付|小计|金额)[^¥￥Yy]{0,14}[¥￥Yy](\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d{1,6}(?:\.\d{1,2})?)/
      );
      if (yenAfterKw) {
        const val = parseFloat(yenAfterKw[1].replace(/,/g, ''));
        if (isPlausibleMealAmount(val)) {
          candidates.push({ value: val, score: hasHighKw ? 110 : 80 });
        }
      }

      const m = compact.match(
        /(?:实付金额|实付款|实付|实际支付|支付金额|付款金额|交易金额|消费金额|价税合计|订单金额|商品总价|合计|总计|应付|小计|金额)[^0-9.-]{0,6}[¥￥Yy\-一]?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d{1,6}(?:\.\d{1,2})?)/
      );
      if (m) {
        const val = parseFloat(m[1].replace(/,/g, ''));
        if (isPlausibleMealAmount(val)) {
          candidates.push({ value: val, score: hasHighKw ? 102 : 74 });
        }
      }
    }

    // 2. Currency symbol ¥ / ￥ or leading minus / Chinese '一'
    const currencyMatches = compact.matchAll(
      /(?:[¥￥]|(?<![\d])[-一])(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d{1,6}(?:\.\d{1,2})?)/g
    );
    for (const m of currencyMatches) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (isPlausibleMealAmount(val)) {
        const hasDecimal = m[1].includes('.');
        candidates.push({
          value: val,
          score: (hasHighKw ? 96 : 85) + (hasDecimal ? 10 : 0),
        });
      }
    }

    // 3. Standalone decimal numbers (XX.XX)
    const decimalMatches = compact.matchAll(/(?<![\d.])(\d{1,5}\.\d{2})(?![\d.])/g);
    for (const m of decimalMatches) {
      const val = parseFloat(m[1]);
      if (isPlausibleMealAmount(val)) {
        const isStandalone = /^[-¥￥Yy一]?\d{1,5}\.\d{2}元?$/.test(compact);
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

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 2020 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

function formatDateParts(year: number, month: number, day: number): string | null {
  if (!isValidCalendarDate(year, month, day)) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function extractDate(text: string, platform: ReceiptPlatform): string | null {
  // Two-digit month (10-12) and day (10-31) FIRST + negative lookahead (?!\d) to prevent truncation
  const fullPattern =
    /(20[2-3]\d)\s*[-/.年]\s*(1[0-2]|0?[1-9])\s*[-/.月]\s*(3[01]|[12]\d|0?[1-9])(?!\d)\s*日?/;

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const datePriority =
    platform === 'e_invoice'
      ? /开票日期|開票日期|日期/
      : platform === 'travel_taxi'
        ? /上车时间|下车时间|行程时间|支付时间|下单时间|时间|日期/
        : /支付时间|支付時間|交易时间|交易時間|付款时间|付款時間|创建时间|創建時間|下单时间|下單時間|消费时间|记账日期|开票日期|日期|时间|時間/;

  // 1. Priority keyword lines
  for (const line of lines) {
    const compact = line.replace(/\s+/g, '');
    if (!datePriority.test(compact)) continue;
    const m = line.match(fullPattern);
    if (m) {
      const formatted = formatDateParts(Number(m[1]), Number(m[2]), Number(m[3]));
      if (formatted) return formatted;
    }
  }

  // 2. Full YYYY-MM-DD / YYYY年MM月DD日 anywhere in text
  const m = text.match(fullPattern);
  if (m) {
    const formatted = formatDateParts(Number(m[1]), Number(m[2]), Number(m[3]));
    if (formatted) return formatted;
  }

  // 3. Cross-fallback: 8-digit YYYYMMDD inside WeChat/Alipay transaction or merchant order IDs
  const orderDateMatch = text.match(
    /(?:单号|單號|订单号|訂單號|流水号)[^\n]{0,30}?(20[2-3]\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])/
  );
  if (orderDateMatch) {
    const formatted = formatDateParts(
      Number(orderDateMatch[1]),
      Number(orderDateMatch[2]),
      Number(orderDateMatch[3])
    );
    if (formatted) return formatted;
  }

  // 4. Month-Day without year (e.g. "11 月 30 日" or "10-25 14:30")
  const mdCnMatch = text.match(/(1[0-2]|0?[1-9])\s*月\s*(3[01]|[12]\d|0?[1-9])(?!\d)\s*日/);
  if (mdCnMatch) {
    const formatted = formatDateParts(
      new Date().getFullYear(),
      Number(mdCnMatch[1]),
      Number(mdCnMatch[2])
    );
    if (formatted) return formatted;
  }

  const mdDashMatch = text.match(/(?<!\d)(1[0-2]|0[1-9])-(3[01]|[12]\d|0[1-9])\s+\d{2}:\d{2}/);
  if (mdDashMatch) {
    const formatted = formatDateParts(
      new Date().getFullYear(),
      Number(mdDashMatch[1]),
      Number(mdDashMatch[2])
    );
    if (formatted) return formatted;
  }

  // 5. Relative dates ("今天" / "昨天") common in bill list screenshots
  if (/昨天\s*\d{1,2}:\d{2}/.test(text)) {
    return formatDateFromTimestamp(Date.now() - 86400000);
  }
  if (/今天\s*\d{1,2}:\d{2}/.test(text)) {
    return formatDateFromTimestamp(Date.now());
  }

  return null;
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
