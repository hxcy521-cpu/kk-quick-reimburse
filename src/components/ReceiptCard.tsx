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
  index: number;
  onUpdate: (updated: ReimbursementItem) => void;
  onDelete: (id: string) => void;
  onReOcr: (item: ReimbursementItem) => void;
  onPreview: (item: ReimbursementItem) => void;
}

export function ReceiptCard({
  item,
  index,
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
    <div className="border-b border-[#EAEFF6] bg-white px-6 py-4 transition-colors">
      {/* Micro Header Row */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-5 items-center justify-center rounded-full bg-[rgba(22,119,255,0.07)] px-2 text-[11px] font-semibold text-[#1677FF]">
            {String(index + 1).padStart(2, '0')}
          </span>
          {item.ocrStatus === 'processing' && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[rgba(22,119,255,0.07)] px-2 py-0.5 text-[11px] font-medium text-[#1677FF]">
              <Loader2 className="h-3 w-3 animate-spin" />
              本地识图中
            </span>
          )}
          {item.ocrStatus === 'error' && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-600">
              <AlertCircle className="h-3 w-3" />
              请手动核对
            </span>
          )}
          {item.ocrStatus === 'done' && item.imageBlob && item.amount === 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
              <AlertCircle className="h-3 w-3" />
              未识出金额
            </span>
          )}
          {item.ocrStatus === 'done' && item.imageWidth > 0 && item.amount > 0 && (
            <span className="micro-label">
              原图 {item.imageWidth}×{item.imageHeight}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {item.imageBlob && item.ocrStatus !== 'processing' && (
            <button
              type="button"
              onClick={() => onReOcr(item)}
              className="rounded-lg p-1.5 text-[#8C98AC] transition hover:bg-[#F7F9FC] hover:text-[#1677FF] active:scale-95"
              title="重新识别"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onDelete(item.id)}
            className="rounded-lg p-1.5 text-[#8C98AC] transition hover:bg-rose-50 hover:text-rose-500 active:scale-95"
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
          <div className="flex items-baseline gap-1 border-b border-[#EAEFF6] pb-1.5 focus-within:border-[#1677FF]">
            <span className="text-[15px] font-semibold text-[#1677FF]">¥</span>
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
              className="w-full bg-transparent text-[22px] font-semibold tracking-[-0.03em] text-[#0B1220] outline-none placeholder:text-[#CBD5E1]"
            />
          </div>

          {/* Date */}
          <div className="flex items-center justify-between gap-2 border-b border-[#F1F5FA] pb-1.5 focus-within:border-[#1677FF]">
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#8C98AC]">
              <Calendar className="h-3 w-3" />
              日期
            </span>
            <input
              type="date"
              value={item.date}
              onChange={(e) => onUpdate({ ...item, date: e.target.value })}
              className="bg-transparent text-right text-[12px] font-semibold text-[#0B1220] outline-none"
            />
          </div>

          {/* People */}
          <div className="flex items-center justify-between gap-2 border-b border-[#F1F5FA] pb-1.5 focus-within:border-[#1677FF]">
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#8C98AC]">
              <Users className="h-3 w-3" />
              人员
            </span>
            <input
              type="text"
              placeholder="默认申请人"
              value={item.people}
              onChange={(e) => onUpdate({ ...item, people: e.target.value })}
              className="w-full bg-transparent text-right text-[12px] font-semibold text-[#0B1220] outline-none placeholder:font-normal placeholder:text-[#B6C2D2]"
            />
          </div>

          {/* Note */}
          <div className="flex items-center justify-between gap-2 pt-0.5 focus-within:text-[#1677FF]">
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#8C98AC]">
              <FileText className="h-3 w-3" />
              备注
            </span>
            <input
              type="text"
              placeholder="餐次 / 事由（选填）"
              value={item.note}
              onChange={(e) => onUpdate({ ...item, note: e.target.value })}
              className="w-full bg-transparent text-right text-[12px] font-medium text-[#4E5B70] outline-none placeholder:font-normal placeholder:text-[#B6C2D2]"
            />
          </div>
        </div>

        {/* Right: Lossless Original Thumbnail */}
        <div className="w-[88px] shrink-0">
          {thumbUrl ? (
            <button
              type="button"
              onClick={() => onPreview(item)}
              className="group relative flex h-full min-h-[126px] w-full items-center justify-center overflow-hidden rounded-xl border border-[#EAEFF6] bg-[#F7F9FC]"
            >
              <img
                src={thumbUrl}
                alt="报销凭证"
                className="h-full max-h-[140px] w-full object-cover"
              />
              <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-0.5 rounded-full bg-[#0B1220]/70 px-1.5 py-0.5 text-[9.5px] font-medium text-white backdrop-blur-xs">
                <Eye className="h-2.5 w-2.5" />
                原图
              </span>
            </button>
          ) : (
            <div className="flex h-full min-h-[126px] w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#DDE5F0] bg-[#F7F9FC] text-[#8C98AC]">
              <ImageOff className="h-4 w-4" />
              <span className="text-[10px]">无截图</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
