import { useEffect, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import type { ReimbursementItem } from '../types';

export interface DuplicateConflict {
  newItem: ReimbursementItem;
  newNumber: number;
  existingItem: ReimbursementItem;
  existingNumber: number;
}

interface DuplicateModalProps {
  conflicts: DuplicateConflict[];
  onDeleteNew: (itemId: string) => void;
  onKeepBoth: (itemId: string) => void;
}

function useBlobUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(blob);
    setUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [blob]);
  return url;
}

export function DuplicateModal({
  conflicts,
  onDeleteNew,
  onKeepBoth,
}: DuplicateModalProps) {
  const active = conflicts[0] ?? null;
  const newThumb = useBlobUrl(active?.newItem.imageBlob ?? null);
  const existingThumb = useBlobUrl(active?.existingItem.imageBlob ?? null);

  if (!active) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/50 p-5 backdrop-blur-md">
      <div className="modal-animate w-full max-w-[380px] rounded-[28px] border border-[var(--line-hair)] bg-[var(--bg-modal)] p-6 shadow-[0_30px_70px_rgba(0,0,0,0.3)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--line-hair)] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[15px] font-semibold text-[var(--ink-primary)]">
                发现疑似重复记录
              </div>
              <div className="mt-0.5 text-[11.5px] text-[var(--ink-muted)]">
                日期与金额完全相同，请确认是否重复上传
              </div>
            </div>
          </div>
          {conflicts.length > 1 && (
            <span className="shrink-0 whitespace-nowrap rounded-full bg-[var(--blue-wash)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--blue-primary)]">
              剩余 {conflicts.length} 组
            </span>
          )}
        </div>

        {/* Highlight summary */}
        <div className="mt-3.5 flex items-center justify-between rounded-2xl bg-[var(--bg-surface)] px-3.5 py-2.5 ring-1 ring-[var(--line-hair)]">
          <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
            {active.newItem.date}
          </span>
          <strong className="text-[18px] font-bold text-[var(--blue-primary)]">
            ¥{active.newItem.amount.toFixed(2)}
          </strong>
        </div>

        {/* Visual comparison */}
        <div className="mt-3.5 grid grid-cols-2 gap-3">
          {/* Existing item */}
          <div className="rounded-2xl border border-[var(--line-hair)] bg-[var(--bg-phone)] p-2.5">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="whitespace-nowrap rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-secondary)]">
                已有记录
              </span>
              <span className="text-[11px] font-bold text-[var(--ink-muted)]">
                {String(active.existingNumber).padStart(2, '0')}
              </span>
            </div>
            <div className="flex h-[112px] items-center justify-center overflow-hidden rounded-xl bg-[var(--bg-surface)]">
              {existingThumb ? (
                <img
                  src={existingThumb}
                  alt="已有凭证"
                  className="h-full w-full object-contain"
                />
              ) : (
                <span className="text-[11px] text-[var(--ink-muted)]">无截图</span>
              )}
            </div>
            <div className="mt-1.5 truncate text-[11px] text-[var(--ink-muted)]">
              {active.existingItem.note || '无备注'}
            </div>
          </div>

          {/* Newly uploaded item */}
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-2.5">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="whitespace-nowrap rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                新上传
              </span>
              <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                {String(active.newNumber).padStart(2, '0')}
              </span>
            </div>
            <div className="flex h-[112px] items-center justify-center overflow-hidden rounded-xl bg-[var(--bg-surface)]">
              {newThumb ? (
                <img
                  src={newThumb}
                  alt="新上传凭证"
                  className="h-full w-full object-contain"
                />
              ) : (
                <span className="text-[11px] text-[var(--ink-muted)]">无截图</span>
              )}
            </div>
            <div className="mt-1.5 truncate text-[11px] text-[var(--ink-muted)]">
              {active.newItem.note || '刚识别完成'}
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onKeepBoth(active.newItem.id)}
            className="whitespace-nowrap rounded-[11px] bg-[var(--bg-surface)] py-2.5 text-[12.5px] font-semibold text-[var(--ink-secondary)] ring-1 ring-[var(--line-hair)] transition active:scale-[0.98]"
          >
            保留两笔
          </button>
          <button
            type="button"
            onClick={() => onDeleteNew(active.newItem.id)}
            className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-[11px] bg-rose-500 py-2.5 text-[12.5px] font-semibold text-white transition hover:bg-rose-600 active:scale-[0.98]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            删除重复项
          </button>
        </div>
      </div>
    </div>
  );
}
