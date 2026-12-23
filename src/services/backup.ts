import type { ProjectFolder, ReimbursementItem } from '../types';
import { triggerDownload } from './excel';

const MAGIC = 'KKB1';

interface BackupImageMeta {
  itemId: string;
  mime: string;
  byteOffset: number;
  byteLength: number;
}

interface BackupManifest {
  version: 1;
  exportedAt: number;
  currentProjectId: string;
  currentApplicant: string;
  savedApplicants: string[];
  projects: ProjectFolder[];
  items: Array<Omit<ReimbursementItem, 'imageBlob'>>;
  images: BackupImageMeta[];
}

export interface ParsedBackup {
  projects: ProjectFolder[];
  items: ReimbursementItem[];
  savedApplicants: string[];
  currentApplicant: string;
  currentProjectId: string;
  exportedAt: number;
}

function getDateTag(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

/**
 * Pack all projects, reimbursement items, and lossless original images into a single
 * fast binary `.kkbackup` file (no Base64 bloat, no heavy JS ZIP compression lag on mobile).
 * Layout: [4B magic "KKB1"][4B uint32BE manifestLen][UTF-8 JSON manifest][concatenated image bytes]
 */
export async function exportFullBackup(params: {
  projects: ProjectFolder[];
  items: ReimbursementItem[];
  savedApplicants: string[];
  currentApplicant: string;
  currentProjectId: string;
}): Promise<{ blob: Blob; fileName: string; skippedImages: number }> {
  const imageChunks: Uint8Array[] = [];
  const imagesMeta: BackupImageMeta[] = [];
  let cursor = 0;
  let skippedImages = 0;

  const serializableItems: Array<Omit<ReimbursementItem, 'imageBlob'>> = [];

  for (const item of params.items) {
    const { imageBlob, ...rest } = item;
    serializableItems.push(rest);

    if (imageBlob) {
      try {
        const ab = await imageBlob.arrayBuffer();
        const bytes = new Uint8Array(ab);
        if (bytes.byteLength > 0) {
          imagesMeta.push({
            itemId: item.id,
            mime: item.imageMime || imageBlob.type || 'image/jpeg',
            byteOffset: cursor,
            byteLength: bytes.byteLength,
          });
          imageChunks.push(bytes);
          cursor += bytes.byteLength;
        }
      } catch {
        skippedImages++;
      }
    }
  }

  const manifest: BackupManifest = {
    version: 1,
    exportedAt: Date.now(),
    currentProjectId: params.currentProjectId,
    currentApplicant: params.currentApplicant,
    savedApplicants: params.savedApplicants,
    projects: params.projects,
    items: serializableItems,
    images: imagesMeta,
  };

  const encoder = new TextEncoder();
  const manifestBytes = encoder.encode(JSON.stringify(manifest));

  const header = new ArrayBuffer(8);
  const headerView = new DataView(header);
  for (let i = 0; i < 4; i++) {
    headerView.setUint8(i, MAGIC.charCodeAt(i));
  }
  headerView.setUint32(4, manifestBytes.byteLength, false);

  const blobParts: BlobPart[] = [
    header,
    manifestBytes,
    ...imageChunks.map((c) => new Uint8Array(c)),
  ];

  const blob = new Blob(blobParts, { type: 'application/octet-stream' });
  const fileName = `KINGKONG报销备份_${getDateTag()}.kkbackup`;
  return { blob, fileName, skippedImages };
}

export async function parseFullBackup(arrayBuffer: ArrayBuffer): Promise<ParsedBackup> {
  if (arrayBuffer.byteLength < 12) {
    throw new Error('备份文件不完整，请确认选择了正确的备份文件');
  }

  const view = new DataView(arrayBuffer);
  const magic = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3)
  );
  if (magic !== MAGIC) {
    throw new Error('文件格式不匹配，请选择由本工具导出的备份文件');
  }

  const manifestLen = view.getUint32(4, false);
  const dataStart = 8 + manifestLen;
  if (manifestLen === 0 || dataStart > arrayBuffer.byteLength) {
    throw new Error('备份文件已损坏，无法读取');
  }

  const decoder = new TextDecoder();
  const manifestJson = decoder.decode(new Uint8Array(arrayBuffer, 8, manifestLen));
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(manifestJson) as BackupManifest;
  } catch {
    throw new Error('备份文件解析失败，请确认文件完整');
  }

  if (manifest.version !== 1 || !Array.isArray(manifest.projects) || !Array.isArray(manifest.items)) {
    throw new Error('不支持的备份文件版本');
  }

  const imageMap = new Map<string, { blob: Blob; mime: string }>();
  for (const meta of manifest.images || []) {
    const start = dataStart + meta.byteOffset;
    const end = start + meta.byteLength;
    if (start >= dataStart && end <= arrayBuffer.byteLength && meta.byteLength > 0) {
      const slice = new Uint8Array(arrayBuffer.slice(start, end));
      imageMap.set(meta.itemId, {
        blob: new Blob([slice], { type: meta.mime || 'image/jpeg' }),
        mime: meta.mime || 'image/jpeg',
      });
    }
  }

  const restoredItems: ReimbursementItem[] = manifest.items.map((raw) => {
    const foundImg = imageMap.get(raw.id);
    return {
      ...raw,
      imageBlob: foundImg?.blob ?? null,
      imageMime: foundImg?.mime ?? raw.imageMime ?? '',
    };
  });

  return {
    projects: manifest.projects,
    items: restoredItems,
    savedApplicants: Array.isArray(manifest.savedApplicants) ? manifest.savedApplicants : [],
    currentApplicant: typeof manifest.currentApplicant === 'string' ? manifest.currentApplicant : '',
    currentProjectId: typeof manifest.currentProjectId === 'string' ? manifest.currentProjectId : '',
    exportedAt: manifest.exportedAt || Date.now(),
  };
}

export async function shareOrDownloadBackup(
  blob: Blob,
  fileName: string
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  try {
    const file = new File([blob], fileName, { type: 'application/octet-stream' });
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      await navigator.share({
        files: [file],
        title: 'KINGKONG 报销数据备份',
      });
      return 'shared';
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'cancelled';
    }
  }

  triggerDownload(blob, fileName);
  return 'downloaded';
}
