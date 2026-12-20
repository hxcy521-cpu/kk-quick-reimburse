import { PlusSquare, Share } from 'lucide-react';

interface InstallGuideModalProps {
  open: boolean;
  onClose: () => void;
  canPromptInstall: boolean;
  onTriggerInstall: () => void;
}

export function InstallGuideModal({
  open,
  onClose,
  canPromptInstall,
  onTriggerInstall,
}: InstallGuideModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/45 p-6 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="modal-animate w-full max-w-[368px] rounded-[28px] border border-[var(--line-hair)] bg-[var(--bg-modal)] p-6 shadow-[0_30px_70px_rgba(0,0,0,0.28)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--line-hair)] pb-3.5">
          <div className="flex items-center gap-2.5">
            <img
              src={`${import.meta.env.BASE_URL}assets/kingkong-logo.png`}
              alt="KINGKONG"
              className="brand-logo h-[26px] w-[26px]"
            />
            <div>
              <div className="text-[15px] font-semibold text-[var(--ink-primary)]">添加到手机主屏幕</div>
              <div className="mt-0.5 text-[11.5px] text-[var(--ink-muted)]">
                像手机 App 一样全屏打开使用
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[16px] text-[var(--ink-secondary)]"
          >
            ×
          </button>
        </div>

        {canPromptInstall && (
          <button
            type="button"
            onClick={onTriggerInstall}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-[11px] bg-[#1677FF] py-3 text-[13px] font-medium text-white transition hover:bg-[#0958D9] active:scale-[0.98]"
          >
            <PlusSquare className="h-4 w-4" />
            立即安装到桌面
          </button>
        )}

        <div className="mt-4 space-y-3 text-[12px] leading-relaxed text-[var(--ink-secondary)]">
          <div className="border-b border-[var(--line-soft)] pb-3">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--ink-primary)]">
              <Share className="h-3.5 w-3.5 text-[var(--blue-primary)]" />
              iPhone / iPad（Safari 浏览器）
            </div>
            <p>1. 点击底部工具栏中间的「分享」按钮。</p>
            <p>2. 向下滑动，点击「添加到主屏幕」→「添加」。</p>
          </div>

          <div>
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--ink-primary)]">
              <PlusSquare className="h-3.5 w-3.5 text-[var(--blue-primary)]" />
              Android（Chrome / Edge / 夸克等）
            </div>
            <p>1. 点击浏览器菜单（⋮）或底部分享按钮。</p>
            <p>2. 选择「安装应用」或「添加到主屏幕」。</p>
          </div>
        </div>
      </div>
    </div>
  );
}
