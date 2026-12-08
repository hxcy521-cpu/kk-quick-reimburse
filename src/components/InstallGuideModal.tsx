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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/36 p-6 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="modal-animate w-full max-w-[368px] rounded-[28px] bg-white p-6 shadow-[0_30px_70px_rgba(11,18,32,0.2)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#EAEFF6] pb-3.5">
          <div className="flex items-center gap-2.5">
            <img
              src={`${import.meta.env.BASE_URL}assets/kingkong-logo.png`}
              alt="KINGKONG"
              className="h-[26px] w-[26px] object-contain mix-blend-multiply"
            />
            <div>
              <div className="text-[15px] font-semibold text-[#0B1220]">添加到手机主屏幕</div>
              <div className="mt-0.5 text-[11.5px] text-[#8C98AC]">
                KINGKONG · 全屏 App 模式运行
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-[#F7F9FC] text-[16px] text-[#4E5B70]"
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

        <div className="mt-4 space-y-3 text-[12px] leading-relaxed text-[#4E5B70]">
          <div className="border-b border-[#F1F5FA] pb-3">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-[#0B1220]">
              <Share className="h-3.5 w-3.5 text-[#1677FF]" />
              iPhone / iPad（Safari 浏览器）
            </div>
            <p>1. 点击底部工具栏中间的「分享」按钮。</p>
            <p>2. 向下滑动，点击「添加到主屏幕」→「添加」。</p>
          </div>

          <div>
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-[#0B1220]">
              <PlusSquare className="h-3.5 w-3.5 text-[#1677FF]" />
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
