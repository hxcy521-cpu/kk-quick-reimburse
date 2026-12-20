import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Eye,
  FileText,
  ImageOff,
  Loader2,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import type { ReimbursementItem } from '../types';

interface ReceiptCardProps {
  item: ReimbursementItem;
  displayNumber: number;
  isDuplicate?: boolean;
  onUpdate: (updated: ReimbursementItem) => void;
  onDelete: (id: string) => void;
  onReOcr: (item: ReimbursementItem) => void;
  onPreview: (item: ReimbursementItem) => void;
}

export function ReceiptCard({
  item,
  displayNumber,
  isDuplicate = false,
  onUpdate,
  onDelete,
  onReOcr,
  onPreview,
}: ReceiptCardProps) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [isEditingAmount, setIsEditingAmount] = useState(false);
  const [amountInput, setAmountInput] = useState<string>(
    item.amount ? String(item.amount) : ''
  );

  useEffect(() => {
    if (!isEditingAmount) {
      setAmountInput(item.amount ? String(item.amount) : '');
    }
  }, [item.amount, item.id, isEditingAmount]);

  useEffect(() => {
    if (!item.imageBlob) {
      setThumbUrl(null);
      return;
    }
    const url = URL.createObjectURL(item.imageBlob);
    setThumbUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [item.imageBlob]);

  const handleAmountChange = (val: string) => {
    setAmountInput(val);
    const parsed = parseFloat(val);
    onUpdate({
      ...item,
      amount: Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : 0,
    });
  };

  const handleAmountBlur = () => {
    setIsEditingAmount(false);
    setAmountInput(item.amount ? String(item.amount) : '');
  };

  return (
    <div className="border-b border-[var(--line-hair)] bg-[var(--bg-phone)] px-6 py-4 transition-colors">
      {/* Micro Header Row */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-5 items-center justify-center rounded-full bg-[var(--blue-wash)] px-2 text-[11px] font-semibold text-[var(--blue-primary)]">
            {String(displayNumber).padStart(2, '0')}
          </span>
          {item.ocrStatus === 'processing' && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[var(--blue-wash)] px-2 py-0.5 text-[11px] font-medium text-[var(--blue-primary)]">
              <Loader2 className="h-3 w-3 animate-spin" />
              正在识别...
            </span>
          )}
          {item.ocrStatus === 'error' && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-500">
              <AlertCircle className="h-3 w-3" />
              请手动核对
            </span>
          )}
          {item.ocrStatus === 'done' && item.imageBlob && item.amount === 0 && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
              <AlertCircle className="h-3 w-3" />
              未识出金额
            </span>
          )}
          {item.ocrStatus === 'done' && item.imageWidth > 0 && item.amount > 0 && (
            <span className="whitespace-nowrap text-[11px] font-medium text-[var(--ink-muted)]">
              高清原图
            </span>
          )}
          {isDuplicate && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-600 dark:text-amber-400">
              <AlertCircle className="h-3 w-3" />
              同日同额
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {item.imageBlob && item.ocrStatus !== 'processing' && (
            <button
              type="button"
              onClick={() => onReOcr(item)}
              className="rounded-lg p-1.5 text-[var(--ink-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--blue-primary)] active:scale-95"
              title="重新识别"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onDelete(item.id)}
            className="rounded-lg p-1.5 text-[var(--ink-muted)] transition hover:bg-rose-500/10 hover:text-rose-500 active:scale-95"
            title="删除记录"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Left hairline fields + Right lossless thumbnail */}
      <div className="flex gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          {/* Amount */}
          <div className="flex items-baseline gap-1 border-b border-[var(--line-hair)] pb-1.5 focus-within:border-[var(--blue-primary)]">
            <span className="text-[15px] font-semibold text-[var(--blue-primary)]">¥</span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              placeholder="0.00"
              value={amountInput}
              onFocus={() => setIsEditingAmount(true)}
              onBlur={handleAmountBlur}
              onChange={(e) => handleAmountChange(e.target.value)}
              className="w-full bg-transparent text-[22px] font-semibold tracking-[-0.03em] text-[var(--ink-primary)] outline-none placeholder:text-[var(--ink-muted)]/50"
            />
          </div>

          {/* Date */}
          <div className="flex items-center justify-between gap-2 border-b border-[var(--line-soft)] pb-1.5 focus-within:border-[var(--blue-primary)]">
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-[var(--ink-muted)]">
              <Calendar className="h-3 w-3" />
              日期
            </span>
            <input
              type="date"
              value={item.date}
              onChange={(e) => onUpdate({ ...item, date: e.target.value })}
              className="bg-transparent text-right text-[12px] font-semibold text-[var(--ink-primary)] outline-none"
            />
          </div>

          {/* People */}
          <div className="flex items-center justify-between gap-2 border-b border-[var(--line-soft)] pb-1.5 focus-within:border-[var(--blue-primary)]">
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-[var(--ink-muted)]">
              <Users className="h-3 w-3" />
              人员
            </span>
            <input
              type="text"
              placeholder="默认申请人"
              value={item.people}
              onChange={(e) => onUpdate({ ...item, people: e.target.value })}
              className="w-full bg-transparent text-right text-[12px] font-semibold text-[var(--ink-primary)] outline-none placeholder:font-normal placeholder:text-[var(--ink-muted)]/70"
            />
          </div>

          {/* Note */}
          <div className="flex items-center justify-between gap-2 pt-0.5 focus-within:text-[var(--blue-primary)]">
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-[var(--ink-muted)]">
              <FileText className="h-3 w-3" />
              备注
            </span>
            <input
              type="text"
              placeholder="餐次 / 事由（选填）"
              value={item.note}
              onChange={(e) => onUpdate({ ...item, note: e.target.value })}
              className="w-full bg-transparent text-right text-[12px] font-medium text-[var(--ink-secondary)] outline-none placeholder:font-normal placeholder:text-[var(--ink-muted)]/70"
            />
          </div>
        </div>

        {/* Right: Lossless Original Thumbnail */}
        <div className="w-[88px] shrink-0">
          {thumbUrl ? (
            <button
              type="button"
              onClick={() => onPreview(item)}
              className="group relative flex h-full min-h-[126px] w-full items-center justify-center overflow-hidden rounded-xl border border-[var(--line-hair)] bg-[var(--bg-surface)]"
            >
              <img
                src={thumbUrl}
                alt="报销凭证"
                className="h-full max-h-[140px] w-full object-cover"
              />
              <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-0.5 rounded-full bg-[#0B1220]/75 px-1.5 py-0.5 text-[9.5px] font-medium text-white backdrop-blur-xs">
                <Eye className="h-2.5 w-2.5" />
                原图
              </span>
            </button>
          ) : (
            <div className="flex h-full min-h-[126px] w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[var(--line-hair)] bg-[var(--bg-surface)] text-[var(--ink-muted)]">
              <ImageOff className="h-4 w-4" />
              <span className="text-[10px]">无截图</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
