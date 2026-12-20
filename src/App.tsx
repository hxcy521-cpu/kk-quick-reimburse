import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  Download,
  FolderOpen,
  Images,
  Layers,
  Loader2,
  Plus,
  ReceiptText,
  RefreshCw,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { registerSW } from 'virtual:pwa-register';
import type { ProjectFolder, ReimbursementItem } from './types';
import {
  clearProjectApplicantItems,
  clearProjectItems,
  DEFAULT_PROJECT_ID,
  DEFAULT_PROJECT_NAME,
  deleteItem,
  getAllItems,
  getCurrentApplicant,
  getCurrentProjectId,
  getProjects,
  getSavedApplicants,
  saveItem,
  saveProjects,
  setCurrentApplicant,
  setCurrentProjectId,
} from './db/storage';
import {
  formatDateFromTimestamp,
  getImageDimensions,
  recognizeReceipt,
} from './services/ocr';
import { exportSingleApplicantExcel, shareOrDownloadExcel } from './services/excel';
import { ReceiptCard } from './components/ReceiptCard';
import { SummaryTab } from './components/SummaryTab';
import { InstallGuideModal } from './components/InstallGuideModal';
import { ProjectModal } from './components/ProjectModal';

type ActiveTab = 'personal' | 'summary';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('personal');
  const [projects, setProjects] = useState<ProjectFolder[]>([
    { id: DEFAULT_PROJECT_ID, name: DEFAULT_PROJECT_NAME, createdAt: Date.now() },
  ]);
  const [currentProjectId, setCurrentProjectIdState] = useState<string>(DEFAULT_PROJECT_ID);
  const [projectModalOpen, setProjectModalOpen] = useState(false);

  const [applicant, setApplicant] = useState<string>('');
  const [savedApplicants, setSavedApplicants] = useState<string[]>([]);
  const [allItems, setAllItems] = useState<ReimbursementItem[]>([]);
  const [loadingDb, setLoadingDb] = useState(true);

  const [ocrBanner, setOcrBanner] = useState<{ text: string; progress: number } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [previewItem, setPreviewItem] = useState<ReimbursementItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [installOpen, setInstallOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [needUpdate, setNeedUpdate] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [projList, curProjId, cur, applicants, items] = await Promise.all([
          getProjects(),
          getCurrentProjectId(),
          getCurrentApplicant(),
          getSavedApplicants(),
          getAllItems(),
        ]);
        if (!mounted) return;
        setProjects(projList);
        setCurrentProjectIdState(curProjId);
        setApplicant(cur);
        setSavedApplicants(applicants);
        setAllItems(items);
      } finally {
        if (mounted) setLoadingDb(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Register PWA Service Worker in prompt mode & check for updates when returning to the app
  useEffect(() => {
    let swReg: ServiceWorkerRegistration | undefined;
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        setNeedUpdate(true);
      },
      onRegisteredSW(_swUrl, registration) {
        swReg = registration;
      },
    });
    updateSwRef.current = updateSW;

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        swReg?.update().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (!previewItem?.imageBlob) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(previewItem.imageBlob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [previewItem]);

  const currentProject = useMemo(
    () => projects.find((p) => p.id === currentProjectId) ?? projects[0],
    [projects, currentProjectId]
  );
  const currentProjectName = currentProject?.name || DEFAULT_PROJECT_NAME;

  const projectItems = useMemo(
    () => allItems.filter((item) => item.projectId === currentProjectId),
    [allItems, currentProjectId]
  );

  const trimmedApplicant = applicant.trim();

  const currentItems = useMemo(() => {
    if (!trimmedApplicant) return [];
    return projectItems.filter((item) => item.applicant === trimmedApplicant);
  }, [projectItems, trimmedApplicant]);

  const currentTotal = useMemo(() => {
    const sum = currentItems.reduce((acc, item) => acc + (Number(item.amount) || 0), 0);
    return Math.round(sum * 100) / 100;
  }, [currentItems]);

  const formattedTotal = currentTotal.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const handleSelectProject = async (projectId: string) => {
    setCurrentProjectIdState(projectId);
    await setCurrentProjectId(projectId);
  };

  const handleCreateProject = async (name: string) => {
    const folder: ProjectFolder = {
      id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      createdAt: Date.now(),
    };
    const next = [folder, ...projects];
    setProjects(next);
    await saveProjects(next);
    setCurrentProjectIdState(folder.id);
    await setCurrentProjectId(folder.id);
    showToast(`已新建并切换到「${name}」`);
  };

  const handleRenameProject = async (projectId: string, newName: string) => {
    const next = projects.map((p) => (p.id === projectId ? { ...p, name: newName } : p));
    setProjects(next);
    await saveProjects(next);
    showToast(`项目名称已更新为「${newName}」`);
  };

  const handleDeleteProject = async (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target || projects.length <= 1) return;
    const count = allItems.filter((i) => i.projectId === projectId).length;
    const msg =
      count > 0
        ? `确定删除项目夹「${target.name}」吗？其中的 ${count} 笔记录也会一并清空。`
        : `确定删除空项目夹「${target.name}」吗？`;
    if (!window.confirm(msg)) return;

    await clearProjectItems(projectId);
    const nextProjects = projects.filter((p) => p.id !== projectId);
    setProjects(nextProjects);
    await saveProjects(nextProjects);
    setAllItems((prev) => prev.filter((i) => i.projectId !== projectId));

    if (currentProjectId === projectId) {
      const fallbackId = nextProjects[0].id;
      setCurrentProjectIdState(fallbackId);
      await setCurrentProjectId(fallbackId);
    }
    showToast(`已删除项目夹「${target.name}」`);
  };

  const handleApplicantChange = async (value: string, remember = false) => {
    setApplicant(value);
    await setCurrentApplicant(value, remember);
    if (remember) {
      const nextList = await getSavedApplicants();
      setSavedApplicants(nextList);
    }
  };

  const ensureApplicantReady = (): string | null => {
    if (!trimmedApplicant) {
      showToast('请先填写「申请人姓名」');
      return null;
    }
    return trimmedApplicant;
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const activeApplicant = ensureApplicantReady();
    if (!activeApplicant) {
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
      return;
    }

    const fileArr = Array.from(files);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';

    const createdItems: ReimbursementItem[] = [];
    const baseOrder = allItems.length > 0 ? Math.max(...allItems.map((i) => i.sortOrder)) + 1 : 1;

    for (let idx = 0; idx < fileArr.length; idx++) {
      const file = fileArr[idx];
      const dims = await getImageDimensions(file);
      const fallbackDate = formatDateFromTimestamp(file.lastModified || Date.now());
      const item: ReimbursementItem = {
        id: `item-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        projectId: currentProjectId,
        applicant: activeApplicant,
        date: fallbackDate,
        amount: 0,
        people: activeApplicant,
        note: '',
        imageBlob: file,
        imageMime: file.type || 'image/jpeg',
        imageWidth: dims.width,
        imageHeight: dims.height,
        ocrStatus: 'processing',
        createdAt: Date.now() + idx,
        sortOrder: baseOrder + idx,
      };
      await saveItem(item);
      createdItems.push(item);
    }

    setAllItems((prev) => [...createdItems.slice().reverse(), ...prev]);
    const nextApplicants = await getSavedApplicants();
    setSavedApplicants(nextApplicants);

    for (let idx = 0; idx < createdItems.length; idx++) {
      const target = createdItems[idx];
      if (!target.imageBlob) continue;
      try {
        const res = await recognizeReceipt(target.imageBlob, (message, progress) => {
          setOcrBanner({
            text: `[${idx + 1}/${createdItems.length}] ${message}`,
            progress,
          });
        });

        const updated: ReimbursementItem = {
          ...target,
          amount: res.amount ?? target.amount,
          date: res.date ?? target.date,
          ocrStatus: 'done',
          ocrRawText: res.rawText,
        };
        await saveItem(updated);
        setAllItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      } catch {
        const failed: ReimbursementItem = { ...target, ocrStatus: 'error' };
        await saveItem(failed);
        setAllItems((prev) => prev.map((x) => (x.id === failed.id ? failed : x)));
      }
    }

    setOcrBanner(null);
    showToast(`已完成 ${createdItems.length} 张凭证识别，请核对金额与日期`);
  };

  const handleAddManualItem = async () => {
    const activeApplicant = ensureApplicantReady();
    if (!activeApplicant) return;
    const baseOrder = allItems.length > 0 ? Math.max(...allItems.map((i) => i.sortOrder)) + 1 : 1;
    const item: ReimbursementItem = {
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      projectId: currentProjectId,
      applicant: activeApplicant,
      date: formatDateFromTimestamp(Date.now()),
      amount: 0,
      people: activeApplicant,
      note: '',
      imageBlob: null,
      imageMime: '',
      imageWidth: 0,
      imageHeight: 0,
      ocrStatus: 'done',
      createdAt: Date.now(),
      sortOrder: baseOrder,
    };
    await saveItem(item);
    setAllItems((prev) => [item, ...prev]);
  };

  const handleUpdateItem = async (updated: ReimbursementItem) => {
    setAllItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    await saveItem(updated);
  };

  const handleDeleteItem = async (id: string) => {
    await deleteItem(id);
    setAllItems((prev) => prev.filter((x) => x.id !== id));
    showToast('已删除该条记录');
  };

  const handleReOcr = async (item: ReimbursementItem) => {
    if (!item.imageBlob) return;
    const processingItem: ReimbursementItem = { ...item, ocrStatus: 'processing' };
    setAllItems((prev) => prev.map((x) => (x.id === item.id ? processingItem : x)));
    try {
      const res = await recognizeReceipt(item.imageBlob, (message, progress) => {
        setOcrBanner({ text: message, progress });
      });
      const updated: ReimbursementItem = {
        ...processingItem,
        amount: res.amount ?? item.amount,
        date: res.date ?? item.date,
        ocrStatus: 'done',
        ocrRawText: res.rawText,
      };
      await saveItem(updated);
      setAllItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      showToast('重新识别完成');
    } catch {
      const failed: ReimbursementItem = { ...processingItem, ocrStatus: 'error' };
      await saveItem(failed);
      setAllItems((prev) => prev.map((x) => (x.id === failed.id ? failed : x)));
      showToast('识别失败，请手动填写');
    } finally {
      setOcrBanner(null);
    }
  };

  const handleClearCurrent = async () => {
    if (!trimmedApplicant || currentItems.length === 0) return;
    if (
      !window.confirm(
        `确定清空「${currentProjectName}」中「${trimmedApplicant}」的 ${currentItems.length} 笔报销记录吗？`
      )
    ) {
      return;
    }
    await clearProjectApplicantItems(currentProjectId, trimmedApplicant);
    setAllItems((prev) =>
      prev.filter((x) => !(x.projectId === currentProjectId && x.applicant === trimmedApplicant))
    );
    showToast(`已清空「${trimmedApplicant}」在本项目的记录`);
  };

  const handleExportSingle = async () => {
    const activeApplicant = ensureApplicantReady();
    if (!activeApplicant) return;
    if (currentItems.length === 0) {
      showToast('当前项目夹下还没有报销记录');
      return;
    }
    setExporting(true);
    try {
      const { blob, fileName } = await exportSingleApplicantExcel(
        activeApplicant,
        currentItems,
        currentProjectName
      );
      const outcome = await shareOrDownloadExcel(
        blob,
        fileName,
        `${currentProjectName}｜${activeApplicant}的餐费报销明细表`
      );
      if (outcome === 'shared') {
        showToast('已调起分享，可直接发给微信或财务');
      } else if (outcome === 'downloaded') {
        showToast(`已保存：${fileName}`);
      }
    } catch {
      showToast('导出报销表失败，请重试');
    } finally {
      setExporting(false);
    }
  };

  const handleTriggerInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
    setInstallOpen(false);
  };

  const photoCount = currentItems.filter((x) => Boolean(x.imageBlob)).length;

  return (
    <div className="app-shell mx-auto flex w-full max-w-[430px] flex-col">
      {/* Top Brand Bar matching expense-suite.html */}
      <header className="safe-top sticky top-0 z-30 border-b border-[#F1F5FA] bg-white/95 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2 px-6 py-2.5">
          <div className="inline-flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium text-[#4E5B70]">
            <img
              src={`${import.meta.env.BASE_URL}assets/kingkong-logo.png`}
              alt="KINGKONG"
              className="h-[19px] w-[19px] shrink-0 object-contain mix-blend-multiply"
            />
            <strong className="shrink-0 text-[11.5px] font-bold tracking-[0.02em] text-[#0B1220]">
              KINGKONG
            </strong>
            <span className="inline-block h-[11px] w-[1px] shrink-0 bg-[#D7DFEA]" />
            <span className="whitespace-nowrap">
              {activeTab === 'personal' ? '餐费报销' : '汇总大表'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setInstallOpen(true)}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#F7F9FC] px-2.5 py-1 text-[11px] font-medium text-[#4E5B70] transition hover:bg-[rgba(22,119,255,0.07)] hover:text-[#1677FF] active:scale-95"
          >
            <Smartphone className="h-3 w-3 text-[#1677FF]" />
            存到主屏
          </button>
        </div>

        {/* Project Folder Switcher Strip */}
        <div className="flex items-center justify-between gap-2 border-t border-[#F1F5FA] bg-[#F7F9FC]/70 px-6 py-2">
          <button
            type="button"
            onClick={() => setProjectModalOpen(true)}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[12px] font-semibold text-[#0B1220] ring-1 ring-[#EAEFF6] transition hover:ring-[#1677FF] active:scale-[0.98]"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#1677FF]" />
            <span className="truncate max-w-[168px]">{currentProjectName}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8C98AC]" />
          </button>

          <button
            type="button"
            onClick={() => setProjectModalOpen(true)}
            className="shrink-0 whitespace-nowrap text-[11px] font-medium text-[#1677FF]"
          >
            切换 / 新建项目夹
          </button>
        </div>

        {/* Manual Update Reminder Banner */}
        {needUpdate && (
          <div className="flex items-center justify-between gap-2 border-t border-[#DBEAFE] bg-[#EFF6FF] px-6 py-2">
            <span className="text-[11.5px] font-medium text-[#0958D9]">
              发现新版本，点击刷新即可使用最新功能
            </span>
            <button
              type="button"
              onClick={() => updateSwRef.current?.(true)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#1677FF] px-3 py-1 text-[11px] font-semibold text-white active:bg-[#0958D9]"
            >
              <RefreshCw className="h-3 w-3" />
              立即更新
            </button>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex flex-1 flex-col pb-[74px] sm:pb-0">
        {loadingDb ? (
          <div className="flex flex-1 flex-col items-center justify-center py-24 text-[#8C98AC]">
            <Loader2 className="h-6 w-6 animate-spin text-[#1677FF]" />
            <span className="mt-2 text-[12px]">正在读取本地记录...</span>
          </div>
        ) : activeTab === 'personal' ? (
          <div className="flex flex-1 flex-col">
            {/* Hidden file inputs */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => handleFilesSelected(e.target.files)}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => handleFilesSelected(e.target.files)}
              className="hidden"
            />

            {/* Asymmetric Hero — Screen 4 Silver-White + Dining 3D */}
            <section className="relative overflow-hidden border-b border-[#EAEFF6] px-6 py-4">
              <div className="relative z-10 max-w-[228px]">
                <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-[rgba(22,119,255,0.07)] px-2.5 py-1 text-[11.5px] font-semibold text-[#1677FF]">
                  <span className="live-dot" />
                  {ocrBanner ? `正在识别 · ${ocrBanner.progress}%` : '随时可录票'}
                </div>

                <div className="flex items-baseline gap-0.5 leading-none">
                  <span className="mr-0.5 text-[20px] font-semibold text-[#1677FF]">¥</span>
                  <strong className="text-[36px] font-semibold tracking-[-0.04em] text-[#0B1220]">
                    {formattedTotal}
                  </strong>
                </div>

                <div className="mt-1.5 text-[12px] font-medium text-[#1677FF]">
                  {currentItems.length} 笔明细 · {photoCount} 张高清原图
                </div>

                <div className="mt-2.5 text-[13px] font-semibold text-[#0B1220]">
                  {trimmedApplicant ? `申请人：${trimmedApplicant}` : '请先在下方填写申请人'}
                </div>
                <p className="mt-1 text-[11px] leading-[1.45] text-[#8C98AC]">
                  记录自动保存在本机 · 导出后可发给财务汇总
                </p>
              </div>

              <div className="hero-visual-mask pointer-events-none absolute top-[10px] right-[-56px] z-0 h-[210px] w-[210px]">
                <img
                  src={`${import.meta.env.BASE_URL}assets/dining-3d.jpeg`}
                  alt=""
                  aria-hidden="true"
                  className="model-img h-full w-full object-contain"
                />
              </div>
            </section>

            {/* 1fr 1fr Hairline Split: Applicant & Capture */}
            <section className="grid grid-cols-2 border-b border-[#EAEFF6] px-6 py-4">
              {/* Left: Applicant */}
              <div className="flex flex-col justify-between border-r border-[#F1F5FA] pr-3.5">
                <span className="text-[11px] font-medium text-[#8C98AC]">报销申请人</span>
                <input
                  type="text"
                  list="saved-applicants-list"
                  placeholder="输入姓名（必填）"
                  value={applicant}
                  onChange={(e) => handleApplicantChange(e.target.value, false)}
                  onBlur={(e) => handleApplicantChange(e.target.value, true)}
                  className="my-2 w-full rounded-lg bg-[#F7F9FC] px-2.5 py-2 text-[13.5px] font-semibold text-[#0B1220] outline-none ring-1 ring-[#EAEFF6] placeholder:font-normal placeholder:text-[#8C98AC] focus:bg-white focus:ring-[#1677FF]"
                />
                <datalist id="saved-applicants-list">
                  {savedApplicants.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>

                {savedApplicants.length > 1 ? (
                  <div className="flex flex-wrap gap-1">
                    {savedApplicants.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => handleApplicantChange(name, true)}
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium transition ${
                          trimmedApplicant === name
                            ? 'bg-[#1677FF] text-white'
                            : 'bg-[#F7F9FC] text-[#4E5B70] hover:text-[#1677FF]'
                        }`}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="text-[10.5px] text-[#8C98AC]">自动带入表头与人员列</span>
                )}
              </div>

              {/* Right: Capture Actions */}
              <div className="flex flex-col justify-between pl-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#8C98AC]">录入凭证</span>
                  <button
                    type="button"
                    onClick={handleAddManualItem}
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#1677FF]"
                  >
                    <Plus className="h-3 w-3" />
                    手添
                  </button>
                </div>

                <div className="my-2 grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="flex flex-col items-center justify-center gap-1 rounded-[11px] bg-[#1677FF] py-2 text-[11.5px] font-medium text-white transition hover:bg-[#0958D9] active:scale-[0.97]"
                  >
                    <Camera className="h-4 w-4" />
                    拍照
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="flex flex-col items-center justify-center gap-1 rounded-[11px] bg-[rgba(22,119,255,0.07)] py-2 text-[11.5px] font-semibold text-[#1677FF] transition hover:bg-[rgba(22,119,255,0.12)] active:scale-[0.97]"
                  >
                    <Images className="h-4 w-4" />
                    相册
                  </button>
                </div>

                <span className="text-[10.5px] text-[#8C98AC]">支持多选批量识图</span>
              </div>
            </section>

            {/* OCR Progress Strip */}
            {ocrBanner && (
              <section className="border-b border-[#EAEFF6] bg-[#F4F8FF]/60 px-6 py-3">
                <div className="mb-1.5 flex items-center justify-between text-[11.5px] font-medium text-[#0B1220]">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1677FF]" />
                    {ocrBanner.text}
                  </span>
                  <span className="font-semibold text-[#1677FF]">{ocrBanner.progress}%</span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-[rgba(22,119,255,0.14)]">
                  <div
                    className="dock-bar-fill h-full rounded-full transition-all duration-200"
                    style={{ width: `${Math.max(8, ocrBanner.progress)}%` }}
                  />
                </div>
              </section>
            )}

            {/* Receipt List (Cardless Hairline Rows) */}
            {currentItems.length === 0 ? (
              <section className="flex flex-1 flex-col items-center justify-center px-8 py-12 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[rgba(22,119,255,0.07)] text-[#1677FF]">
                  <ReceiptText className="h-5 w-5" />
                </div>
                <p className="mt-3 text-[13.5px] font-semibold text-[#0B1220]">
                  {trimmedApplicant ? '暂无餐费凭证' : '先填写左侧「申请人」姓名'}
                </p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[#8C98AC]">
                  点击「拍照」或「相册」选图，自动识别金额与日期，导出表格时自动附带高清原图。
                </p>
              </section>
            ) : (
              <div>
                <div className="flex items-center justify-between border-b border-[#F1F5FA] bg-[#F7F9FC]/60 px-6 py-2">
                  <span className="text-[11px] font-medium text-[#8C98AC]">报销明细（{currentItems.length} 笔）</span>
                  <button
                    type="button"
                    onClick={handleClearCurrent}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8C98AC] transition hover:text-rose-500"
                  >
                    <Trash2 className="h-3 w-3" />
                    清空当前
                  </button>
                </div>

                {currentItems.map((item, idx) => (
                  <ReceiptCard
                    key={item.id}
                    item={item}
                    index={idx}
                    onUpdate={handleUpdateItem}
                    onDelete={handleDeleteItem}
                    onReOcr={handleReOcr}
                    onPreview={setPreviewItem}
                  />
                ))}
              </div>
            )}

            {/* Seamless Bottom Action Dock with KINGKONG Watermark */}
            <section className="bottom-dock-bg relative mt-auto overflow-hidden px-6 py-5">
              <img
                src={`${import.meta.env.BASE_URL}assets/kingkong-logo.png`}
                alt=""
                aria-hidden="true"
                className="pointer-events-none absolute right-3 bottom-2 h-[72px] w-[72px] object-contain opacity-[0.045] mix-blend-multiply select-none"
              />

              <div className="relative z-10 flex items-center justify-between gap-2 text-[11.5px]">
                <strong className="truncate text-[12.5px] font-semibold text-[#0B1220]">
                  {currentProjectName} · 单人报销导出
                </strong>
                <span className="shrink-0 whitespace-nowrap text-[#4E5B70]">
                  {trimmedApplicant || '未填申请人'}
                </span>
              </div>

              <div className="relative z-10 mt-3 flex items-center gap-3.5">
                <div className="flex flex-1 flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#4E5B70]">
                    <span>小写金额合计</span>
                    <strong className="font-semibold text-[#0B1220]">¥{formattedTotal}</strong>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-[rgba(22,119,255,0.14)]">
                    <div
                      className="dock-bar-fill h-full rounded-full transition-all"
                      style={{ width: currentItems.length > 0 ? '100%' : '0%' }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={currentItems.length === 0 || exporting}
                  onClick={handleExportSingle}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-[11px] bg-[#1677FF] px-4 py-2.5 text-[12.5px] font-medium text-white transition hover:bg-[#0958D9] active:scale-[0.98] disabled:bg-[#CBD5E1]"
                >
                  {exporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  导出 / 分享
                </button>
              </div>

              <div className="relative z-10 mt-3 flex items-center justify-between text-[10.5px] text-[#8C98AC]">
                <span>右侧横向排图 · 保留高清原图</span>
                <span>可直接发给汇总人合并</span>
              </div>
            </section>
          </div>
        ) : (
          <SummaryTab projectName={currentProjectName} projectLocalItems={projectItems} />
        )}
      </main>

      {/* Flat White Bottom Tab Bar matching expense-suite.html */}
      <nav
        aria-label="底部导航"
        className="safe-bottom fixed right-0 bottom-0 left-0 z-30 mx-auto w-full max-w-[430px] border-t border-[#F1F5FA] bg-white/95 backdrop-blur-md sm:sticky sm:bottom-0"
      >
        <div className="flex h-[60px] items-center px-3.5">
          <button
            type="button"
            onClick={() => setActiveTab('personal')}
            className={`flex flex-1 flex-col items-center justify-center gap-1 text-[10px] font-medium transition ${
              activeTab === 'personal' ? 'text-[#1677FF]' : 'text-[#8C98AC]'
            }`}
          >
            <ReceiptText className="h-[18px] w-[18px]" strokeWidth={activeTab === 'personal' ? 2 : 1.8} />
            <span>个人报销</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('summary')}
            className={`flex flex-1 flex-col items-center justify-center gap-1 text-[10px] font-medium transition ${
              activeTab === 'summary' ? 'text-[#1677FF]' : 'text-[#8C98AC]'
            }`}
          >
            <Layers className="h-[18px] w-[18px]" strokeWidth={activeTab === 'summary' ? 2 : 1.8} />
            <span>汇总大表</span>
          </button>
        </div>
      </nav>

      {/* Toast */}
      {toast && (
        <div className="fixed right-4 bottom-20 left-4 z-50 mx-auto max-w-[340px] rounded-full bg-[#0B1220]/90 px-4 py-2 text-center text-[12px] font-medium text-white shadow-lg backdrop-blur-xs">
          {toast}
        </div>
      )}

      {/* Original Image Lightbox Modal (expense-suite modal-sheet style) */}
      {previewItem && previewUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/50 p-5 backdrop-blur-md"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="modal-animate flex max-h-[88dvh] w-full max-w-[390px] flex-col rounded-[28px] bg-white p-5 shadow-[0_30px_70px_rgba(11,18,32,0.24)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EAEFF6] pb-3">
              <div className="flex items-center gap-2.5">
                <img
                  src={`${import.meta.env.BASE_URL}assets/kingkong-logo.png`}
                  alt="KINGKONG"
                  className="h-[24px] w-[24px] object-contain mix-blend-multiply"
                />
                <div>
                  <div className="text-[14px] font-semibold text-[#0B1220]">原图凭证预览</div>
                  <div className="text-[11px] text-[#8C98AC]">
                    {previewItem.imageWidth > 0
                      ? `${previewItem.imageWidth} × ${previewItem.imageHeight} px · 高清原图`
                      : '高清原图'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                aria-label="关闭"
                className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-[#F7F9FC] text-[16px] text-[#4E5B70]"
              >
                ×
              </button>
            </div>

            <div className="my-3 flex flex-1 items-center justify-center overflow-auto rounded-2xl bg-[#F7F9FC] p-2">
              <img
                src={previewUrl}
                alt="原图凭证"
                className="max-h-[54dvh] max-w-full rounded-xl object-contain"
              />
            </div>

            {previewItem.ocrRawText && (
              <details className="rounded-xl bg-[#F7F9FC] px-3 py-2 text-[11.5px] text-[#4E5B70]">
                <summary className="cursor-pointer font-semibold text-[#0B1220]">
                  查看识别出的文字
                </summary>
                <pre className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap text-[11px] text-[#4E5B70]">
                  {previewItem.ocrRawText}
                </pre>
              </details>
            )}
          </div>
        </div>
      )}

      {/* Project Folder Manager Modal */}
      <ProjectModal
        open={projectModalOpen}
        onClose={() => setProjectModalOpen(false)}
        projects={projects}
        currentProjectId={currentProjectId}
        allItems={allItems}
        onSelect={handleSelectProject}
        onCreate={handleCreateProject}
        onRename={handleRenameProject}
        onDelete={handleDeleteProject}
      />

      {/* PWA Install Guide Modal */}
      <InstallGuideModal
        open={installOpen}
        onClose={() => setInstallOpen(false)}
        canPromptInstall={Boolean(deferredPrompt)}
        onTriggerInstall={handleTriggerInstall}
      />
    </div>
  );
}
