import { useRef, useState } from 'react';
import {
  CheckSquare,
  Download,
  Loader2,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ImportedApplicantSheet, ReimbursementItem } from '../types';
import {
  exportMasterSummaryExcel,
  importApplicantExcelFromBuffer,
  shareOrDownloadExcel,
} from '../services/excel';

function toFriendlyError(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    // Translate raw iOS Safari / WebKit errors into clear Chinese user messages
    if (/not be found|NotFoundError|NotReadableError/i.test(err.message + err.name)) {
      return '部分文件已被手机系统临时回收，请重新选择文件后再试';
    }
    if (/[\u4e00-\u9fa5]/.test(err.message)) {
      return err.message;
    }
  }
  return fallback;
}

interface SummaryTabProps {
  projectName: string;
  projectLocalItems: ReimbursementItem[];
}

export function SummaryTab({ projectName, projectLocalItems }: SummaryTabProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importedSheets, setImportedSheets] = useState<ImportedApplicantSheet[]>([]);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Group local items by applicant, sorted ascending (1, 2, 3...) for Excel export
  const localGroupMap = new Map<string, ReimbursementItem[]>();
  for (const item of projectLocalItems) {
    const key = item.applicant.trim() || '未命名申请人';
    const arr = localGroupMap.get(key) ?? [];
    arr.push(item);
    localGroupMap.set(key, arr);
  }
  const localGroups = Array.from(localGroupMap.entries()).map(([applicant, items]) => {
    const ascItems = [...items].sort(
      (a, b) => a.createdAt - b.createdAt || a.sortOrder - b.sortOrder
    );
    return {
      applicant,
      items: ascItems,
      total: Math.round(ascItems.reduce((s, x) => s + (Number(x.amount) || 0), 0) * 100) / 100,
    };
  });

  const [excludedLocal, setExcludedLocal] = useState<Record<string, boolean>>({});

  const toggleLocalApplicant = (applicant: string) => {
    setExcludedLocal((prev) => ({ ...prev, [applicant]: !prev[applicant] }));
  };

  const handleImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    setImporting(true);
    try {
      // Read ALL selected files into memory immediately in parallel so iOS Safari
      // cannot revoke File handles while parsing earlier sheets!
      const fileArr = Array.from(files);
      const loaded = await Promise.all(
        fileArr.map(async (f) => ({
          name: f.name,
          buf: await f.arrayBuffer(),
        }))
      );
      const parsed: ImportedApplicantSheet[] = [];
      for (const entry of loaded) {
        const sheet = await importApplicantExcelFromBuffer(entry.buf, entry.name);
        parsed.push(sheet);
      }
      setImportedSheets((prev) => [...prev, ...parsed]);
    } catch (err) {
      setErrorMsg(toFriendlyError(err, '导入表格失败，请确认选择的是标准报销表'));
    } finally {
      setImporting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const removeImportedSheet = (id: string) => {
    setImportedSheets((prev) => prev.filter((s) => s.id !== id));
  };

  const selectedLocalGroups = localGroups.filter((g) => !excludedLocal[g.applicant]);
  const combinedGroups: Array<{ applicant: string; items: ReimbursementItem[] }> = [
    ...selectedLocalGroups.map((g) => ({ applicant: g.applicant, items: g.items })),
    ...importedSheets.map((s) => ({ applicant: s.applicant, items: s.items })),
  ].filter((g) => g.items.length > 0);

  const totalItemsCount = combinedGroups.reduce((s, g) => s + g.items.length, 0);
  const grandTotal =
    Math.round(
      combinedGroups.reduce(
        (s, g) => s + g.items.reduce((gs, item) => gs + (Number(item.amount) || 0), 0),
        0
      ) * 100
    ) / 100;

  const formattedGrand = grandTotal.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const handleExportMaster = async () => {
    if (combinedGroups.length === 0) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    setExporting(true);
    try {
      const { blob, fileName, skippedImages } = await exportMasterSummaryExcel(
        combinedGroups,
        projectName
      );
      await shareOrDownloadExcel(
        blob,
        fileName,
        `KINGKONG 餐费报销汇总大表（${projectName}）`
      );
      if (skippedImages > 0) {
        setNoticeMsg(
          `汇总大表已生成！其中有 ${skippedImages} 张旧记录原图因系统缓存过期已跳过，可在表格对应位置查看标注。`
        );
      }
    } catch (err) {
      setErrorMsg(toFriendlyError(err, '导出汇总大表失败，请重试'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      {/* Asymmetric Hero */}
      <section className="relative overflow-hidden border-b border-[var(--line-hair)] px-6 py-4">
        <div className="hero-dark-glow pointer-events-none absolute inset-0 z-0" />

        <div className="relative z-10 max-w-[240px]">
          <div className="mb-3 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--blue-wash)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--blue-primary)]">
            <span className="live-dot" />
            多人汇总 · 自动算合计
          </div>

          <div className="flex items-baseline gap-0.5 leading-none">
            <span className="mr-0.5 text-[20px] font-semibold text-[var(--blue-primary)]">¥</span>
            <strong className="text-[36px] font-semibold tracking-[-0.04em] text-[var(--ink-primary)]">
              {formattedGrand}
            </strong>
          </div>

          <div className="mt-1.5 text-[12px] font-medium text-[var(--blue-primary)]">
            {combinedGroups.length} 位申请人 · 共 {totalItemsCount} 笔
          </div>

          <div className="mt-2 truncate text-[12.5px] font-semibold text-[var(--ink-primary)]">
            当前项目：{projectName}
          </div>

          <p className="mt-1 text-[11px] leading-[1.5] text-[var(--ink-muted)]">
            按申请人分段算小计，底部自动算总计
          </p>
        </div>

        <div className="hero-dining-visual hero-visual-mask pointer-events-none absolute top-[6px] right-[-58px] z-0 h-[206px] w-[206px]">
          <img
            src={`${import.meta.env.BASE_URL}assets/dining-3d.jpeg`}
            alt=""
            aria-hidden="true"
            className="model-img h-full w-full object-contain opacity-90"
          />
        </div>
      </section>

      {errorMsg && (
        <div className="border-b border-rose-500/20 bg-rose-500/10 px-6 py-2.5 text-[11.5px] font-medium text-rose-500">
          {errorMsg}
        </div>
      )}

      {noticeMsg && (
        <div className="border-b border-amber-500/20 bg-amber-500/10 px-6 py-2.5 text-[11.5px] font-medium text-amber-600 dark:text-amber-400">
          {noticeMsg}
        </div>
      )}

      {/* Section 1: Import individual sheets */}
      <section className="border-b border-[var(--line-hair)] px-6 py-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-medium text-[var(--ink-muted)]">第一步</span>
            <h2 className="mt-0.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
              导入他人报销表
            </h2>
          </div>
          <span className="shrink-0 whitespace-nowrap rounded-full bg-[var(--blue-wash)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--blue-primary)]">
            支持多选
          </span>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          multiple
          onChange={(e) => handleImportFiles(e.target.files)}
          className="hidden"
        />

        <button
          type="button"
          disabled={importing}
          onClick={() => fileInputRef.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--blue-primary)]/40 bg-[var(--blue-wash)] py-3.5 text-[12.5px] font-semibold text-[var(--blue-primary)] transition active:scale-[0.99] disabled:opacity-60"
        >
          {importing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              正在读取表格与高清原图...
            </>
          ) : (
            <>
              <Upload className="h-4 w-4" />
              选择多份个人报销表合并
            </>
          )}
        </button>

        {importedSheets.length > 0 && (
          <div className="mt-3 divide-y divide-[var(--line-soft)] border-t border-[var(--line-soft)]">
            {importedSheets.map((sheet) => {
              const sub =
                Math.round(sheet.items.reduce((s, x) => s + (Number(x.amount) || 0), 0) * 100) /
                100;
              const imgCount = sheet.items.filter((x) => Boolean(x.imageBlob)).length;
              return (
                <div key={sheet.id} className="flex items-center justify-between py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                        {sheet.applicant}
                      </span>
                      <span className="shrink-0 whitespace-nowrap rounded-full bg-[var(--blue-wash)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--blue-primary)]">
                        {sheet.items.length} 笔 · {imgCount} 图
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--ink-muted)]">
                      {sheet.fileName}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 pl-2">
                    <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                      ¥{sub.toFixed(2)}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeImportedSheet(sheet.id)}
                      className="rounded-lg p-1.5 text-[var(--ink-muted)] hover:bg-rose-500/10 hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Local applicants */}
      <section className="border-b border-[var(--line-hair)] px-6 py-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-medium text-[var(--ink-muted)]">第二步</span>
            <h2 className="mt-0.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
              本项目已录入申请人
            </h2>
          </div>
          <span className="shrink-0 whitespace-nowrap text-[11px] text-[var(--ink-muted)]">
            点击勾选纳入
          </span>
        </div>

        {localGroups.length === 0 ? (
          <p className="py-3 text-[12px] text-[var(--ink-muted)]">
            当前项目夹暂无本机记录，可直接导入他人的报销表合并。
          </p>
        ) : (
          <div className="divide-y divide-[var(--line-soft)] border-t border-[var(--line-soft)]">
            {localGroups.map((g) => {
              const checked = !excludedLocal[g.applicant];
              return (
                <button
                  key={g.applicant}
                  type="button"
                  onClick={() => toggleLocalApplicant(g.applicant)}
                  className={`flex w-full items-center justify-between py-2.5 text-left transition ${
                    checked ? 'opacity-100' : 'opacity-45'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {checked ? (
                      <CheckSquare className="h-4 w-4 text-[var(--blue-primary)]" />
                    ) : (
                      <Square className="h-4 w-4 text-[var(--ink-muted)]" />
                    )}
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--ink-primary)]">
                        {g.applicant}
                      </div>
                      <div className="text-[11px] text-[var(--ink-muted)]">
                        {g.items.length} 笔本机明细
                      </div>
                    </div>
                  </div>
                  <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    ¥{g.total.toFixed(2)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Seamless Bottom Action Dock with KINGKONG Watermark */}
      <section className="bottom-dock-bg relative mt-auto overflow-hidden px-6 py-5">
        <img
          src={`${import.meta.env.BASE_URL}assets/kingkong-logo.png`}
          alt=""
          aria-hidden="true"
          className="dock-watermark-img pointer-events-none absolute right-3 bottom-2 h-[72px] w-[72px] select-none"
        />

        <div className="relative z-10 flex items-center justify-between gap-2 text-[11.5px]">
          <strong className="truncate text-[12.5px] font-semibold text-[var(--ink-primary)]">
            {projectName} · 汇总大表
          </strong>
          <span className="shrink-0 whitespace-nowrap text-[var(--ink-secondary)]">
            {combinedGroups.length} 人 / {totalItemsCount} 笔
          </span>
        </div>

        <div className="relative z-10 mt-3 flex items-center gap-3.5">
          <div className="flex flex-1 flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--ink-secondary)]">
              <span>餐费合计</span>
              <strong className="font-semibold text-[var(--ink-primary)]">¥{formattedGrand}</strong>
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--blue-wash)]">
              <div
                className="dock-bar-fill h-full rounded-full transition-all"
                style={{ width: combinedGroups.length > 0 ? '100%' : '0%' }}
              />
            </div>
          </div>

          <button
            type="button"
            disabled={combinedGroups.length === 0 || exporting}
            onClick={handleExportMaster}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[11px] bg-[#1677FF] px-4 py-2.5 text-[12.5px] font-medium text-white transition hover:bg-[#0958D9] active:scale-[0.98] disabled:opacity-40"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            导出 / 分享大表
          </button>
        </div>

        <div className="relative z-10 mt-3 flex items-center justify-between gap-2 text-[10.5px] text-[var(--ink-muted)]">
          <span>右侧按人横向排图 · 保留高清原图</span>
          <span className="shrink-0 whitespace-nowrap">小计与总计自动算好</span>
        </div>
      </section>
    </div>
  );
}
