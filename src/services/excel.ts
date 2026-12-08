import ExcelJS from 'exceljs';
import type { ImportedApplicantSheet, ReimbursementItem } from '../types';
import { getImageDimensions } from './ocr';

const IMAGE_COL_INDEX = 5; // 0-based index for Column F (6th column)
const IMAGE_COL_WIDTH = 30; // Excel character width (~215px)
const IMAGE_ROW_HEIGHT_PT = 175; // ~233px row height for crisp preview while keeping lossless original bytes
const BOX_MAX_W_PX = 195;
const BOX_MAX_H_PX = 215;

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
};

/**
 * Prepare lossless image buffer for ExcelJS.
 * - JPEG and PNG are embedded using their exact original bytes (100% lossless, zero re-encoding).
 * - Other formats (WebP/AVIF/etc.) are converted to PNG at exact original pixel dimensions.
 */
async function prepareLosslessExcelImage(
  blob: Blob,
  mime: string,
  width: number,
  height: number
): Promise<{ buffer: ArrayBuffer; extension: 'jpeg' | 'png'; width: number; height: number }> {
  const lower = (mime || blob.type || '').toLowerCase();
  let w = width;
  let h = height;
  if (!w || !h) {
    const dim = await getImageDimensions(blob);
    w = dim.width || 800;
    h = dim.height || 1200;
  }

  if (lower.includes('jpeg') || lower.includes('jpg')) {
    return { buffer: await blob.arrayBuffer(), extension: 'jpeg', width: w, height: h };
  }
  if (lower.includes('png')) {
    return { buffer: await blob.arrayBuffer(), extension: 'png', width: w, height: h };
  }

  // Convert WebP / other formats to lossless PNG at exact original resolution
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(bitmap, 0, 0);
  }
  const realW = bitmap.width;
  const realH = bitmap.height;
  bitmap.close();

  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG conversion failed'))), 'image/png');
  });
  return {
    buffer: await pngBlob.arrayBuffer(),
    extension: 'png',
    width: realW,
    height: realH,
  };
}

function fitInBox(imgW: number, imgH: number, maxW: number, maxH: number): { width: number; height: number } {
  if (!imgW || !imgH) return { width: maxW, height: maxH };
  const ratio = Math.min(maxW / imgW, maxH / imgH);
  return {
    width: Math.max(24, Math.round(imgW * ratio)),
    height: Math.max(24, Math.round(imgH * ratio)),
  };
}

function setupColumns(sheet: ExcelJS.Worksheet) {
  sheet.columns = [
    { key: 'seq', width: 14 },
    { key: 'date', width: 15 },
    { key: 'amount', width: 14 },
    { key: 'people', width: 16 },
    { key: 'note', width: 24 },
    { key: 'image', width: IMAGE_COL_WIDTH },
  ];
}

function styleHeaderRow(row: ExcelJS.Row) {
  row.height = 28;
  row.eachCell((cell) => {
    cell.font = { name: '微软雅黑', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1677FF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = THIN_BORDER;
  });
}

function styleDataRow(row: ExcelJS.Row, hasImage: boolean) {
  row.height = hasImage ? IMAGE_ROW_HEIGHT_PT : 26;
  row.eachCell((cell, colNumber) => {
    cell.font = { name: '微软雅黑', size: 10, color: { argb: 'FF1E293B' } };
    cell.border = THIN_BORDER;
    if (colNumber === 3) {
      cell.numFmt = '#,##0.00';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else if (colNumber === 5) {
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    } else {
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    }
  });
}

function styleSubtotalRow(row: ExcelJS.Row, isGrandTotal = false) {
  row.height = isGrandTotal ? 30 : 26;
  row.eachCell((cell, colNumber) => {
    cell.font = {
      name: '微软雅黑',
      size: isGrandTotal ? 12 : 11,
      bold: true,
      color: { argb: isGrandTotal ? 'FF9A3412' : 'FF0F172A' },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: isGrandTotal ? 'FFFFEDD5' : 'FFF1F5F9' },
    };
    cell.border = THIN_BORDER;
    if (colNumber === 3) {
      cell.numFmt = '#,##0.00';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else if (colNumber === 1) {
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
    } else {
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }
  });
}

async function embedRowImage(
  workbook: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  rowNumber: number,
  item: ReimbursementItem
) {
  if (!item.imageBlob) return;
  const prepared = await prepareLosslessExcelImage(
    item.imageBlob,
    item.imageMime,
    item.imageWidth,
    item.imageHeight
  );
  const imageId = workbook.addImage({
    buffer: prepared.buffer,
    extension: prepared.extension,
  });
  const display = fitInBox(prepared.width, prepared.height, BOX_MAX_W_PX, BOX_MAX_H_PX);
  // Center visually inside cell F (col index 5, 0-based row = rowNumber - 1)
  const cellW = 215;
  const cellH = 233;
  const colOffset = Math.max(0.03, ((cellW - display.width) / 2) / cellW);
  const rowOffset = Math.max(0.03, ((cellH - display.height) / 2) / cellH);

  sheet.addImage(imageId, {
    tl: { col: IMAGE_COL_INDEX + colOffset, row: rowNumber - 1 + rowOffset },
    ext: { width: display.width, height: display.height },
    editAs: 'oneCell',
  });
}

function getYearMonthTag(): string {
  const now = new Date();
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名';
}

export async function exportSingleApplicantExcel(
  applicant: string,
  items: ReimbursementItem[]
): Promise<{ blob: Blob; fileName: string }> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '快报销 Web App';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('餐费报销明细表');
  setupColumns(sheet);

  // Row 1: Title
  sheet.mergeCells('A1:F1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = '餐费报销明细表';
  titleCell.font = { name: '微软雅黑', size: 16, bold: true, color: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 36;

  // Row 2: Applicant Info
  sheet.mergeCells('A2:F2');
  const applicantCell = sheet.getCell('A2');
  applicantCell.value = `申请人：${applicant}`;
  applicantCell.font = { name: '微软雅黑', size: 11, bold: true, color: { argb: 'FF1677FF' } };
  applicantCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F6FF' } };
  applicantCell.alignment = { vertical: 'middle', horizontal: 'left' };
  sheet.getRow(2).height = 26;

  // Row 3: Table Header
  const headerRow = sheet.addRow(['序号', '日期', '金额', '人员', '备注', '凭证截图（原图）']);
  styleHeaderRow(headerRow);

  const dataStartRow = 4;
  let subtotal = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const amt = Number(item.amount) || 0;
    subtotal += amt;
    const row = sheet.addRow([
      i + 1,
      item.date || '',
      amt,
      item.people || applicant,
      item.note || '',
      item.imageBlob ? '' : '无截图',
    ]);
    styleDataRow(row, Boolean(item.imageBlob));
    await embedRowImage(workbook, sheet, row.number, item);
  }

  const dataEndRow = dataStartRow + items.length - 1;
  const subRow = sheet.addRow([
    '小写金额合计：',
    '',
    items.length > 0
      ? { formula: `SUM(C${dataStartRow}:C${dataEndRow})`, result: Math.round(subtotal * 100) / 100 }
      : 0,
    applicant,
    '',
    '',
  ]);
  styleSubtotalRow(subRow, false);

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const fileName = `餐费报销明细表_${sanitizeFileName(applicant)}_${getYearMonthTag()}.xlsx`;
  return { blob, fileName };
}

export async function exportMasterSummaryExcel(
  groups: Array<{ applicant: string; items: ReimbursementItem[] }>
): Promise<{ blob: Blob; fileName: string }> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '快报销 Web App';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('餐费报销汇总表');
  setupColumns(sheet);

  // Row 1: Title
  sheet.mergeCells('A1:F1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = '餐费报销明细表';
  titleCell.font = { name: '微软雅黑', size: 16, bold: true, color: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 36;

  // Row 2: Header (aligns directly with the master template)
  const headerRow = sheet.addRow(['序号', '日期', '金额', '人员', '备注', '凭证截图（原图）']);
  styleHeaderRow(headerRow);

  const subtotalCells: string[] = [];
  let grandTotal = 0;

  for (const group of groups) {
    if (group.items.length === 0) continue;
    const startRow = sheet.rowCount + 1;
    let groupTotal = 0;

    for (let i = 0; i < group.items.length; i++) {
      const item = group.items[i];
      const amt = Number(item.amount) || 0;
      groupTotal += amt;
      const row = sheet.addRow([
        i + 1,
        item.date || '',
        amt,
        item.people || group.applicant,
        item.note || '',
        item.imageBlob ? '' : '无截图',
      ]);
      styleDataRow(row, Boolean(item.imageBlob));
      await embedRowImage(workbook, sheet, row.number, item);
    }

    const endRow = sheet.rowCount;
    const roundedGroupTotal = Math.round(groupTotal * 100) / 100;
    grandTotal += roundedGroupTotal;

    const subRow = sheet.addRow([
      '小写金额合计：',
      '',
      { formula: `SUM(C${startRow}:C${endRow})`, result: roundedGroupTotal },
      group.applicant,
      '',
      '',
    ]);
    styleSubtotalRow(subRow, false);
    subtotalCells.push(`C${subRow.number}`);
  }

  const grandRow = sheet.addRow([
    '餐费合计：',
    '',
    subtotalCells.length > 0
      ? { formula: `SUM(${subtotalCells.join(',')})`, result: Math.round(grandTotal * 100) / 100 }
      : 0,
    '',
    '',
    '',
  ]);
  styleSubtotalRow(grandRow, true);

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const fileName = `餐费报销明细表_汇总_${getYearMonthTag()}.xlsx`;
  return { blob, fileName };
}

function getCellText(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('result' in v && v.result !== undefined && v.result !== null) {
      return String(v.result);
    }
    if ('richText' in v && Array.isArray(v.richText)) {
      return v.richText.map((r) => r.text).join('');
    }
    if (v instanceof Date) {
      const y = v.getFullYear();
      const m = String(v.getMonth() + 1).padStart(2, '0');
      const d = String(v.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  return String(v).trim();
}

function getCellNumber(cell: ExcelJS.Cell): number {
  const v = cell.value;
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'result' in v && typeof v.result === 'number') {
    return v.result;
  }
  const n = parseFloat(getCellText(cell).replace(/[,¥￥]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Import an individual applicant's .xlsx file, preserving embedded original-resolution images.
 */
export async function importApplicantExcel(file: File): Promise<ImportedApplicantSheet> {
  const workbook = new ExcelJS.Workbook();
  const arrayBuffer = await file.arrayBuffer();
  await workbook.xlsx.load(arrayBuffer);

  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new Error(`文件「${file.name}」中未找到工作表`);
  }

  // Detect applicant name from Row 2 ("申请人：XXX") or filename
  let applicant = '';
  for (let r = 1; r <= Math.min(5, sheet.rowCount); r++) {
    const txt = getCellText(sheet.getRow(r).getCell(1));
    const m = txt.match(/申请人[：:]\s*(.+)/);
    if (m && m[1].trim()) {
      applicant = m[1].trim();
      break;
    }
  }
  if (!applicant) {
    const fnMatch = file.name.match(/餐费报销明细表_([^_.]+)/);
    if (fnMatch && fnMatch[1] && fnMatch[1] !== '汇总') {
      applicant = fnMatch[1].trim();
    }
  }

  // Map 1-based rowNumber -> original image Blob from workbook media
  const rowImageMap = new Map<number, { blob: Blob; mime: string }>();
  for (const img of sheet.getImages()) {
    const media = workbook.getImage(Number(img.imageId));
    if (!media || !media.buffer) continue;
    const ext = (media.extension || 'png').toLowerCase();
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`;
    const rawBuf = media.buffer as ArrayBuffer | Uint8Array;
    const bytes = rawBuf instanceof Uint8Array ? new Uint8Array(rawBuf) : new Uint8Array(rawBuf);
    const blob = new Blob([bytes], { type: mime });
    // Anchor row in ExcelJS is 0-based float (e.g. 3.04 for Excel row 4)
    const tlRow =
      typeof img.range.tl.nativeRow === 'number'
        ? img.range.tl.nativeRow
        : Math.floor(img.range.tl.row);
    const excelRowNumber = Math.floor(tlRow) + 1;
    rowImageMap.set(excelRowNumber, { blob, mime });
  }

  const items: ReimbursementItem[] = [];
  const now = Date.now();

  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const c1 = getCellText(row.getCell(1));
    const c2 = getCellText(row.getCell(2));
    const c3Num = getCellNumber(row.getCell(3));
    const c4 = getCellText(row.getCell(4));
    const c5 = getCellText(row.getCell(5));

    // Skip title, applicant line, header, subtotal, and total rows
    if (
      c1.includes('餐费报销') ||
      c1.includes('申请人') ||
      c1 === '序号' ||
      c1.includes('小写金额合计') ||
      c1.includes('餐费合计')
    ) {
      continue;
    }

    const imgEntry = rowImageMap.get(r);
    const hasMeaningfulData = Boolean(c2 || c3Num > 0 || c4 || c5 || imgEntry);
    if (!hasMeaningfulData) continue;

    if (!applicant && c4) {
      applicant = c4;
    }

    let imgW = 0;
    let imgH = 0;
    if (imgEntry) {
      const dim = await getImageDimensions(imgEntry.blob);
      imgW = dim.width;
      imgH = dim.height;
    }

    items.push({
      id: `imp-${now}-${r}-${Math.random().toString(36).slice(2, 7)}`,
      applicant: applicant || '未命名申请人',
      date: c2,
      amount: Math.round(c3Num * 100) / 100,
      people: c4 || applicant || '未命名申请人',
      note: c5,
      imageBlob: imgEntry?.blob ?? null,
      imageMime: imgEntry?.mime ?? '',
      imageWidth: imgW,
      imageHeight: imgH,
      ocrStatus: 'done',
      createdAt: now + r,
      sortOrder: r,
    });
  }

  const finalApplicant = applicant || file.name.replace(/\.xlsx$/i, '');
  for (const item of items) {
    item.applicant = finalApplicant;
    if (!item.people) item.people = finalApplicant;
  }

  return {
    id: `sheet-${now}-${Math.random().toString(36).slice(2, 7)}`,
    applicant: finalApplicant,
    fileName: file.name,
    items,
    importedAt: now,
  };
}

export function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
