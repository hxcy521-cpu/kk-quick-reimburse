import ExcelJS from 'exceljs';
import type { ImportedApplicantSheet, ReimbursementItem } from '../types';
import { getImageDimensions } from './ocr';

const DATA_ROW_HEIGHT_PT = 24;
const PROOFS_PER_ROW = 8;
const PROOF_START_COL_0 = 6; // 0-based index 6 = Column G (Col F is a narrow spacer)
const PROOF_COL_WIDTH = 22; // ~160px wide so captions like "程阳 #1 · ¥255.50" never clip
const PROOF_CELL_W_PX = 160;
const PROOF_IMAGE_ROWS = 9; // 9 * 24pt = 216pt (~240–288px) — generous clearance above caption row on all DPIs
const PROOF_CELL_H_PX = 240;
const PROOF_BOX_MAX_W_PX = 140;
const PROOF_BOX_MAX_H_PX = 200;
const EMU_PER_PX = 9525;

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
};

/**
 * Estimate visual character width in Excel units (CJK/full-width = 2.1, ASCII = 1.1).
 */
function calcDisplayWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    w += ch.charCodeAt(0) > 127 ? 2.1 : 1.1;
  }
  return w;
}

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

function setupColumns(
  sheet: ExcelJS.Worksheet,
  allItems: ReimbursementItem[],
  applicants: string[]
) {
  let maxPeopleW = 14;
  let maxNoteW = 20;
  let maxAmountW = 13;

  for (const name of applicants) {
    maxPeopleW = Math.max(maxPeopleW, Math.ceil(calcDisplayWidth(name)) + 4);
  }

  for (const item of allItems) {
    if (item.people) {
      maxPeopleW = Math.max(maxPeopleW, Math.ceil(calcDisplayWidth(item.people)) + 4);
    }
    if (item.note) {
      maxNoteW = Math.max(maxNoteW, Math.ceil(calcDisplayWidth(item.note)) + 4);
    }
    const amtStr = (Number(item.amount) || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    maxAmountW = Math.max(maxAmountW, Math.ceil(calcDisplayWidth(amtStr)) + 4);
  }

  const peopleColW = Math.min(34, Math.max(14, maxPeopleW));
  const noteColW = Math.min(38, Math.max(20, maxNoteW));
  const amountColW = Math.min(18, Math.max(13, maxAmountW));

  const cols: Partial<ExcelJS.Column>[] = [
    { key: 'seq', width: 18 }, // A — fits "小写金额合计：" with generous breathing room
    { key: 'date', width: 14 }, // B
    { key: 'amount', width: amountColW }, // C
    { key: 'people', width: peopleColW }, // D — auto-fit for multiple people
    { key: 'note', width: noteColW }, // E — auto-fit for notes
    { key: 'spacer', width: 3 }, // F (clean visual gap)
  ];
  for (let i = 0; i < PROOFS_PER_ROW; i++) {
    cols.push({ key: `proof_${i + 1}`, width: PROOF_COL_WIDTH }); // G..N
  }
  sheet.columns = cols;

  return { peopleColW, noteColW };
}

function styleLeftHeaderRow(sheet: ExcelJS.Worksheet, rowNum: number) {
  const row = sheet.getRow(rowNum);
  row.height = 26;
  const headers = ['序号', '日期', '金额', '人员', '备注'];
  headers.forEach((text, i) => {
    const cell = row.getCell(i + 1);
    cell.value = text;
    cell.font = { name: '微软雅黑', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1677FF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = THIN_BORDER;
  });
}

function writeLeftDataRow(
  sheet: ExcelJS.Worksheet,
  rowNum: number,
  seq: number,
  date: string,
  amount: number,
  people: string,
  note: string,
  colWidths: { peopleColW: number; noteColW: number }
) {
  const row = sheet.getRow(rowNum);

  // Auto-adjust row height if people or note wraps across multiple lines
  const peopleLines = Math.max(1, Math.ceil(calcDisplayWidth(people) / Math.max(8, colWidths.peopleColW - 2)));
  const noteLines = Math.max(1, Math.ceil(calcDisplayWidth(note) / Math.max(10, colWidths.noteColW - 2)));
  const maxLines = Math.max(peopleLines, noteLines);
  row.height = Math.max(DATA_ROW_HEIGHT_PT, maxLines * 17 + 8);

  const values = [seq, date, amount, people, note];
  values.forEach((val, i) => {
    const cell = row.getCell(i + 1);
    cell.value = val;
    cell.font = { name: '微软雅黑', size: 10, color: { argb: 'FF0B1220' } };
    cell.border = THIN_BORDER;
    if (i === 2) {
      cell.numFmt = '#,##0.00';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else if (i === 3) {
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    } else if (i === 4) {
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    } else {
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }
  });
}

function writeLeftSubtotalRow(
  sheet: ExcelJS.Worksheet,
  rowNum: number,
  label: string,
  amountCellValue: ExcelJS.CellValue,
  applicantLabel: string,
  isGrandTotal = false
) {
  const row = sheet.getRow(rowNum);
  row.height = isGrandTotal ? 28 : 25;
  const values: ExcelJS.CellValue[] = [label, '', amountCellValue, applicantLabel, ''];
  values.forEach((val, i) => {
    const cell = row.getCell(i + 1);
    cell.value = val;
    cell.font = {
      name: '微软雅黑',
      size: isGrandTotal ? 11.5 : 10.5,
      bold: true,
      color: { argb: isGrandTotal ? 'FF0958D9' : 'FF0B1220' },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: isGrandTotal ? 'FFE0EEFF' : 'FFF4F8FF' },
    };
    cell.border = THIN_BORDER;
    if (i === 2) {
      cell.numFmt = '#,##0.00';
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else if (i === 0) {
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
    } else {
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    }
  });
}

function setupRightProofHeader(sheet: ExcelJS.Worksheet, subtitle: string) {
  sheet.mergeCells('G1:N1');
  const proofTitle = sheet.getCell('G1');
  proofTitle.value = '付款凭证 / PAYMENT PROOFS';
  proofTitle.font = { name: '微软雅黑', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
  proofTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0958D9' } };
  proofTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

  sheet.mergeCells('G2:N2');
  const proofSub = sheet.getCell('G2');
  proofSub.value = subtitle;
  proofSub.font = { name: '微软雅黑', size: 9.5, color: { argb: 'FF4E5B70' } };
  proofSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F6FF' } };
  proofSub.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
}

function ensureCompactRowHeights(sheet: ExcelJS.Worksheet, fromRow: number, toRow: number) {
  for (let r = fromRow; r <= toRow; r++) {
    const row = sheet.getRow(r);
    if (!row.height) {
      row.height = DATA_ROW_HEIGHT_PT;
    }
  }
}

interface ProofEntry {
  item: ReimbursementItem;
  caption: string;
}

/**
 * Place proof images horizontally (up to 8 per band) starting at `startRow` in Columns G..N,
 * with a crisp light-blue caption bar directly beneath each image.
 * Gracefully skips any legacy expired iOS File handles without aborting the export.
 */
async function placeHorizontalProofBands(
  workbook: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  proofs: ProofEntry[],
  startRow: number
): Promise<{ nextRow: number; skippedImages: number }> {
  if (proofs.length === 0) return { nextRow: startRow, skippedImages: 0 };

  let currentRow = startRow;
  let skippedImages = 0;

  for (let offset = 0; offset < proofs.length; offset += PROOFS_PER_ROW) {
    const band = proofs.slice(offset, offset + PROOFS_PER_ROW);
    const imgStartRow = currentRow;
    const imgEndRow = imgStartRow + PROOF_IMAGE_ROWS - 1;
    const captionRow = imgStartRow + PROOF_IMAGE_ROWS;

    ensureCompactRowHeights(sheet, imgStartRow, captionRow);

    const capRowObj = sheet.getRow(captionRow);
    capRowObj.height = DATA_ROW_HEIGHT_PT;
    for (let slot = 0; slot < PROOFS_PER_ROW; slot++) {
      const col1Based = PROOF_START_COL_0 + 1 + slot;
      const cell = capRowObj.getCell(col1Based);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
      cell.font = { name: '微软雅黑', size: 9.5, bold: true, color: { argb: 'FF1677FF' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = THIN_BORDER;
    }

    for (let slot = 0; slot < band.length; slot++) {
      const entry = band[slot];
      const col1Based = PROOF_START_COL_0 + 1 + slot;
      capRowObj.getCell(col1Based).value = entry.caption;

      // Merge the 9-row image slot into one clean white framed cell (no gridlines behind image)
      sheet.mergeCells(imgStartRow, col1Based, imgEndRow, col1Based);
      const mergedCell = sheet.getRow(imgStartRow).getCell(col1Based);
      mergedCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      mergedCell.border = THIN_BORDER;

      if (!entry.item.imageBlob) continue;
      try {
        const prepared = await prepareLosslessExcelImage(
          entry.item.imageBlob,
          entry.item.imageMime,
          entry.item.imageWidth,
          entry.item.imageHeight
        );
        const imageId = workbook.addImage({
          buffer: prepared.buffer,
          extension: prepared.extension,
        });

        const display = fitInBox(
          prepared.width,
          prepared.height,
          PROOF_BOX_MAX_W_PX,
          PROOF_BOX_MAX_H_PX
        );

        const padLeftPx = Math.max(6, Math.round((PROOF_CELL_W_PX - display.width) / 2));
        const padTopPx = Math.max(8, Math.round((PROOF_CELL_H_PX - display.height) / 2));

        sheet.addImage(imageId, {
          tl: {
            nativeCol: PROOF_START_COL_0 + slot,
            nativeColOff: padLeftPx * EMU_PER_PX,
            nativeRow: imgStartRow - 1,
            nativeRowOff: padTopPx * EMU_PER_PX,
          } as unknown as ExcelJS.Anchor,
          ext: {
            width: display.width,
            height: display.height,
          },
          editAs: 'oneCell',
        });
      } catch {
        skippedImages++;
        mergedCell.value = '原图已失效\n请重新上传';
        mergedCell.font = { name: '微软雅黑', size: 9, color: { argb: 'FF94A3B8' } };
        mergedCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      }
    }

    currentRow = captionRow + 2;
  }

  return { nextRow: currentRow, skippedImages };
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
  items: ReimbursementItem[],
  projectName?: string
): Promise<{ blob: Blob; fileName: string; skippedImages: number }> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'KINGKONG 餐费快速报销';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('餐费报销明细表');
  const colWidths = setupColumns(sheet, items, [applicant]);
  const cleanProject = (projectName || '').trim();

  sheet.mergeCells('A1:E1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = '餐费报销明细表';
  titleCell.font = { name: '微软雅黑', size: 15, bold: true, color: { argb: 'FF0B1220' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 34;

  sheet.mergeCells('A2:E2');
  const applicantCell = sheet.getCell('A2');
  applicantCell.value = cleanProject
    ? `项目：${cleanProject} ｜ 申请人：${applicant}`
    : `申请人：${applicant}`;
  applicantCell.font = { name: '微软雅黑', size: 10.5, bold: true, color: { argb: 'FF1677FF' } };
  applicantCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F6FF' } };
  applicantCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(2).height = 24;

  setupRightProofHeader(
    sheet,
    `每排最多 ${PROOFS_PER_ROW} 张 · 按序号横向排布 · 原图分辨率无损保留`
  );

  styleLeftHeaderRow(sheet, 3);

  const dataStartRow = 4;
  let subtotal = 0;
  const proofEntries: ProofEntry[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const amt = Number(item.amount) || 0;
    subtotal += amt;
    const seq = i + 1;
    writeLeftDataRow(
      sheet,
      dataStartRow + i,
      seq,
      item.date || '',
      amt,
      item.people || applicant,
      item.note || '',
      colWidths
    );
    if (item.imageBlob) {
      proofEntries.push({
        item,
        caption: `第${seq}笔 · ¥${amt.toFixed(2)}`,
      });
    }
  }

  const dataEndRow = dataStartRow + items.length - 1;
  const subRowNum = dataStartRow + items.length;
  writeLeftSubtotalRow(
    sheet,
    subRowNum,
    '小写金额合计：',
    items.length > 0
      ? { formula: `SUM(C${dataStartRow}:C${dataEndRow})`, result: Math.round(subtotal * 100) / 100 }
      : 0,
    '',
    false
  );

  const { skippedImages } = await placeHorizontalProofBands(workbook, sheet, proofEntries, 3);

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const projPart = cleanProject ? `_${sanitizeFileName(cleanProject)}` : '';
  const fileName = `餐费报销明细表${projPart}_${sanitizeFileName(applicant)}_${getYearMonthTag()}.xlsx`;
  return { blob, fileName, skippedImages };
}

export async function exportMasterSummaryExcel(
  groups: Array<{ applicant: string; items: ReimbursementItem[] }>,
  projectName?: string
): Promise<{ blob: Blob; fileName: string; skippedImages: number }> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'KINGKONG 餐费快速报销';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('餐费报销汇总表');
  const flatItems = groups.flatMap((g) => g.items);
  const colWidths = setupColumns(
    sheet,
    flatItems,
    groups.map((g) => g.applicant)
  );
  const cleanProject = (projectName || '').trim();

  sheet.mergeCells('A1:E1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = '餐费报销明细表';
  titleCell.font = { name: '微软雅黑', size: 15, bold: true, color: { argb: 'FF0B1220' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 34;

  let leftRow = 3;
  let rightRow = 3;
  let totalSkippedImages = 0;

  if (cleanProject) {
    sheet.mergeCells('A2:E2');
    const projCell = sheet.getCell('A2');
    projCell.value = `项目：${cleanProject}`;
    projCell.font = { name: '微软雅黑', size: 10.5, bold: true, color: { argb: 'FF1677FF' } };
    projCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F6FF' } };
    projCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    sheet.getRow(2).height = 24;
    styleLeftHeaderRow(sheet, 3);
    leftRow = 4;
  } else {
    styleLeftHeaderRow(sheet, 2);
  }

  setupRightProofHeader(
    sheet,
    `按申请人分段 · 每排最多 ${PROOFS_PER_ROW} 张 · 保留高清原图`
  );
  const subtotalCells: string[] = [];
  let grandTotal = 0;

  for (const group of groups) {
    if (group.items.length === 0) continue;
    const startRow = leftRow;
    let groupTotal = 0;
    const proofEntries: ProofEntry[] = [];

    for (let i = 0; i < group.items.length; i++) {
      const item = group.items[i];
      const amt = Number(item.amount) || 0;
      groupTotal += amt;
      const seq = i + 1;
      writeLeftDataRow(
        sheet,
        leftRow,
        seq,
        item.date || '',
        amt,
        item.people || group.applicant,
        item.note || '',
        colWidths
      );
      if (item.imageBlob) {
        proofEntries.push({
          item,
          caption: `${group.applicant} #${seq} · ¥${amt.toFixed(2)}`,
        });
      }
      leftRow++;
    }

    const endRow = leftRow - 1;
    const roundedGroupTotal = Math.round(groupTotal * 100) / 100;
    grandTotal += roundedGroupTotal;

    writeLeftSubtotalRow(
      sheet,
      leftRow,
      '小写金额合计：',
      { formula: `SUM(C${startRow}:C${endRow})`, result: roundedGroupTotal },
      '',
      false
    );
    subtotalCells.push(`C${leftRow}`);
    leftRow++;

    if (proofEntries.length > 0) {
      ensureCompactRowHeights(sheet, rightRow, rightRow);
      sheet.mergeCells(rightRow, PROOF_START_COL_0 + 1, rightRow, PROOF_START_COL_0 + PROOFS_PER_ROW);
      const bannerCell = sheet.getRow(rightRow).getCell(PROOF_START_COL_0 + 1);
      bannerCell.value = `申请人：${group.applicant} · 共 ${proofEntries.length} 张凭证 · 小计 ¥${roundedGroupTotal.toFixed(2)}`;
      bannerCell.font = { name: '微软雅黑', size: 10, bold: true, color: { argb: 'FF0B1220' } };
      bannerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      bannerCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      rightRow++;

      const placed = await placeHorizontalProofBands(workbook, sheet, proofEntries, rightRow);
      rightRow = placed.nextRow;
      totalSkippedImages += placed.skippedImages;
    }
  }

  writeLeftSubtotalRow(
    sheet,
    leftRow,
    '餐费合计：',
    subtotalCells.length > 0
      ? { formula: `SUM(${subtotalCells.join(',')})`, result: Math.round(grandTotal * 100) / 100 }
      : 0,
    '',
    true
  );

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const projPart = cleanProject ? `_${sanitizeFileName(cleanProject)}` : '';
  const fileName = `餐费报销明细表${projPart}_汇总_${getYearMonthTag()}.xlsx`;
  return { blob, fileName, skippedImages: totalSkippedImages };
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
 * Import an individual applicant's .xlsx from an already-read ArrayBuffer
 * (prevents iOS Safari from revoking temporary File handles during multi-file imports).
 */
export async function importApplicantExcelFromBuffer(
  arrayBuffer: ArrayBuffer,
  fileName: string
): Promise<ImportedApplicantSheet> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);

  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new Error(`文件「${fileName}」中未找到有效工作表`);
  }

  let applicant = '';
  let projectName = '';
  for (let r = 1; r <= Math.min(5, sheet.rowCount); r++) {
    const txt = getCellText(sheet.getRow(r).getCell(1));
    const projMatch = txt.match(/项目[：:]\s*([^｜|\n]+)/);
    if (projMatch && projMatch[1].trim()) {
      projectName = projMatch[1].trim();
    }
    const m = txt.match(/申请人[：:]\s*([^｜|\n]+)/);
    if (m && m[1].trim()) {
      applicant = m[1].trim();
      break;
    }
  }
  if (!applicant) {
    const fnMatch = fileName.match(/餐费报销明细表_(?:[^_.]+_)?([^_.]+)_\d{6}/);
    if (fnMatch && fnMatch[1] && fnMatch[1] !== '汇总') {
      applicant = fnMatch[1].trim();
    } else {
      const legacyMatch = fileName.match(/餐费报销明细表_([^_.]+)/);
      if (legacyMatch && legacyMatch[1] && legacyMatch[1] !== '汇总') {
        applicant = legacyMatch[1].trim();
      }
    }
  }

  const seqImageMap = new Map<number, { blob: Blob; mime: string }>();
  const rowImageMap = new Map<number, { blob: Blob; mime: string }>();
  const orderedGalleryImages: Array<{ row: number; col: number; blob: Blob; mime: string }> = [];

  for (const img of sheet.getImages()) {
    const media = workbook.getImage(Number(img.imageId));
    if (!media || !media.buffer) continue;
    const ext = (media.extension || 'png').toLowerCase();
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`;
    const rawBuf = media.buffer as ArrayBuffer | Uint8Array;
    const bytes = rawBuf instanceof Uint8Array ? new Uint8Array(rawBuf) : new Uint8Array(rawBuf);
    const blob = new Blob([bytes], { type: mime });

    const tlRow0 =
      typeof img.range.tl.nativeRow === 'number'
        ? img.range.tl.nativeRow
        : Math.floor(img.range.tl.row);
    const tlCol0 =
      typeof img.range.tl.nativeCol === 'number'
        ? img.range.tl.nativeCol
        : Math.floor(img.range.tl.col);
    const excelRow = Math.floor(tlRow0) + 1;
    const excelCol = Math.floor(tlCol0) + 1;

    if (tlCol0 >= PROOF_START_COL_0) {
      let matchedSeq: number | null = null;
      for (let scanR = excelRow; scanR <= Math.min(sheet.rowCount, excelRow + 14); scanR++) {
        const cap = getCellText(sheet.getRow(scanR).getCell(excelCol));
        const m = cap.match(/(?:第(\d+)笔|#(\d+))/);
        if (m) {
          matchedSeq = Number(m[1] || m[2]);
          break;
        }
      }
      if (matchedSeq && matchedSeq > 0) {
        seqImageMap.set(matchedSeq, { blob, mime });
      } else {
        orderedGalleryImages.push({ row: excelRow, col: excelCol, blob, mime });
      }
    } else {
      rowImageMap.set(excelRow, { blob, mime });
    }
  }

  orderedGalleryImages.sort((a, b) => a.row - b.row || a.col - b.col);

  const items: ReimbursementItem[] = [];
  const now = Date.now();
  let seqCounter = 0;

  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const c1 = getCellText(row.getCell(1));
    const c2 = getCellText(row.getCell(2));
    const c3Num = getCellNumber(row.getCell(3));
    const c4 = getCellText(row.getCell(4));
    const c5 = getCellText(row.getCell(5));

    if (
      c1.includes('餐费报销') ||
      c1.includes('申请人') ||
      c1.startsWith('项目：') ||
      c1.startsWith('项目:') ||
      c1 === '序号' ||
      c1.includes('小写金额合计') ||
      c1.includes('餐费合计')
    ) {
      continue;
    }

    const legacyImg = rowImageMap.get(r);
    const hasMeaningfulData = Boolean(c2 || c3Num > 0 || c4 || c5 || legacyImg);
    if (!hasMeaningfulData) continue;

    seqCounter++;
    const parsedSeq = /^\d+$/.test(c1) ? Number(c1) : seqCounter;

    if (!applicant && c4) {
      applicant = c4;
    }

    const imgEntry =
      seqImageMap.get(parsedSeq) ??
      legacyImg ??
      (orderedGalleryImages[seqCounter - 1]
        ? { blob: orderedGalleryImages[seqCounter - 1].blob, mime: orderedGalleryImages[seqCounter - 1].mime }
        : undefined);

    let imgW = 0;
    let imgH = 0;
    if (imgEntry) {
      const dim = await getImageDimensions(imgEntry.blob);
      imgW = dim.width;
      imgH = dim.height;
    }

    items.push({
      id: `imp-${now}-${r}-${Math.random().toString(36).slice(2, 7)}`,
      projectId: 'imported',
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

  const finalApplicant = applicant || fileName.replace(/\.xlsx$/i, '');
  for (const item of items) {
    item.applicant = finalApplicant;
    if (!item.people) item.people = finalApplicant;
  }

  return {
    id: `sheet-${now}-${Math.random().toString(36).slice(2, 7)}`,
    applicant: finalApplicant,
    projectName: projectName || undefined,
    fileName,
    items,
    importedAt: now,
  };
}

export async function importApplicantExcel(file: File): Promise<ImportedApplicantSheet> {
  const arrayBuffer = await file.arrayBuffer();
  return importApplicantExcelFromBuffer(arrayBuffer, file.name);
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

/**
 * Prefer native iOS/Android Share Sheet (Web Share API with files) so users can
 * send the .xlsx directly to WeChat/Finance; fall back to standard download on desktop
 * or if native share is unavailable.
 */
export async function shareOrDownloadExcel(
  blob: Blob,
  fileName: string,
  title?: string
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  try {
    const file = new File([blob], fileName, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      await navigator.share({
        files: [file],
        title: title || fileName,
      });
      return 'shared';
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'cancelled';
    }
    // Any other share error (e.g. gesture timeout) falls back cleanly to file download
  }

  triggerDownload(blob, fileName);
  return 'downloaded';
}
