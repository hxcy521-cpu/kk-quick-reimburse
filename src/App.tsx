import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  Download,
  FolderOpen,
  Images,
  Layers,
  Loader2,
  Moon,
  Plus,
  ReceiptText,
  RefreshCw,
  Smartphone,
  Sun,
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
import { exportFullBackup, parseFullBackup, shareOrDownloadBackup } from './services/backup';
import { ReceiptCard } from './components/ReceiptCard';
import { SummaryTab } from './components/SummaryTab';
import { InstallGuideModal } from './components/InstallGuideModal';
import { ProjectModal } from './components/ProjectModal';
import { DuplicateModal, type DuplicateConflict } from './components/DuplicateModal';

type ActiveTab = 'personal' | 'summary';
type ThemeMode = 'light' | 'dark';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('personal');
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem('kk-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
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
  const [duplicateQueue, setDuplicateQueue] = useState<DuplicateConflict[]>([]);
  const allItemsRef = useRef<ReimbursementItem[]>([]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.getElementById('theme-color-meta');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0B1220' : '#FFFFFF');
    }
    try {
      localStorage.setItem('kk-theme', theme);
    } catch {
      // Ignore storage quota errors
    }
  }, [theme]);

  useEffect(() => {
    allItemsRef.current = allItems;
  }, [allItems]);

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

  // Newest-first for convenient mobile viewing; displayNumber counts ascending (05 -> 04 -> ... -> 01)
  const currentItems = useMemo(() => {
    if (!trimmedApplicant) return [];
    return projectItems.filter((item) => item.applicant === trimmedApplicant);
  }, [projectItems, trimmedApplicant]);

  const currentTotal = useMemo(() => {
    const sum = currentItems.reduce((acc, item) => acc + (Number(item.amount) || 0), 0);
    return Math.round(sum * 100) / 100;
  }, [currentItems]);

  // Identify any items sharing exact same date + same amount (>0) within current project & applicant
  const duplicateIdSet = useMemo(() => {
    const keyMap = new Map<string, string[]>();
    for (const item of currentItems) {
      if (!item.date || !(item.amount > 0)) continue;
      const key = `${item.date}|${item.amount.toFixed(2)}`;
      const arr = keyMap.get(key) ?? [];
      arr.push(item.id);
      keyMap.set(key, arr);
    }
    const dupIds = new Set<string>();
    for (const ids of keyMap.values()) {
      if (ids.length > 1) {
        for (const id of ids) dupIds.add(id);
      }
    }
    return dupIds;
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

  const handleExportBackup = async () => {
    try {
      const { blob, fileName, skippedImages } = await exportFullBackup({
        projects,
        items: allItems,
        savedApplicants,
        currentApplicant: trimmedApplicant,
        currentProjectId,
      });
      const outcome = await shareOrDownloadBackup(blob, fileName);
      if (skippedImages > 0) {
        showToast(`已导出备份，其中 ${skippedImages} 张已失效旧图未能打包`);
      } else if (outcome === 'shared') {
        showToast('已调起分享，可发给微信文件传输助手保存');
      } else if (outcome === 'downloaded') {
        showToast(`已保存备份：${fileName}`);
      }
    } catch {
      showToast('导出备份失败，请重试');
    }
  };

  const handleImportBackup = async (file: File) => {
    try {
      const ab = await file.arrayBuffer();
      const parsed = await parseFullBackup(ab);

      // Smart merge projects (reuse existing project if same id or same name)
      const mergedProjects = [...projects];
      const projectIdRemap = new Map<string, string>();
      for (const p of parsed.projects) {
        const byId = mergedProjects.find((x) => x.id === p.id);
        if (byId) {
          projectIdRemap.set(p.id, byId.id);
          continue;
        }
        const byName = mergedProjects.find((x) => x.name === p.name);
        if (byName) {
          projectIdRemap.set(p.id, byName.id);
          continue;
        }
        mergedProjects.push(p);
        projectIdRemap.set(p.id, p.id);
      }
      await saveProjects(mergedProjects);
      setProjects(mergedProjects);

      // Smart merge items (skip any item ID already present locally)
      const existingIds = new Set(allItemsRef.current.map((x) => x.id));
      let addedCount = 0;
      const newItems: ReimbursementItem[] = [];
      for (const item of parsed.items) {
        if (existingIds.has(item.id)) continue;
        const mapped: ReimbursementItem = {
          ...item,
          projectId: projectIdRemap.get(item.projectId) ?? item.projectId ?? DEFAULT_PROJECT_ID,
        };
        await saveItem(mapped);
        newItems.push(mapped);
        addedCount++;
      }

      const nextAll = [...newItems, ...allItemsRef.current].sort(
        (a, b) => b.createdAt - a.createdAt || b.sortOrder - a.sortOrder
      );
      allItemsRef.current = nextAll;
      setAllItems(nextAll);

      // Restore applicants & current applicant if empty
      for (const name of parsed.savedApplicants) {
        if (name.trim()) {
          await setCurrentApplicant(name.trim(), true);
        }
      }
      if (!trimmedApplicant && parsed.currentApplicant) {
        setApplicant(parsed.currentApplicant);
        await setCurrentApplicant(parsed.currentApplicant, true);
      } else if (trimmedApplicant) {
        await setCurrentApplicant(trimmedApplicant, true);
      }
      const nextApplicants = await getSavedApplicants();
      setSavedApplicants(nextApplicants);

      showToast(
        addedCount > 0
          ? `恢复成功！已导入 ${addedCount} 笔记录与高清原图`
          : '备份中的记录本机均已存在，无需重复导入'
      );
    } catch (err) {
      const msg =
        err instanceof Error && /[\u4e00-\u9fa5]/.test(err.message)
          ? err.message
          : '恢复备份失败，请确认选择的是正确的备份文件';
      showToast(msg);
    }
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

    // Immediately materialize all selected Files into standalone binary Blobs
    // so iOS Safari never revokes temporary file handles later during export!
    const materialized = await Promise.all(
      fileArr.map(async (file) => {
        try {
          const buf = await file.arrayBuffer();
          const mime = file.type || 'image/jpeg';
          return {
            blob: new Blob([buf], { type: mime }),
            mime,
            lastModified: file.lastModified || Date.now(),
          };
        } catch {
          return null;
        }
      })
    );
    const validFiles = materialized.filter(
      (x): x is { blob: Blob; mime: string; lastModified: number } => x !== null
    );
    if (validFiles.length === 0) {
      showToast('读取所选图片失败，请重新选择');
      return;
    }

    const createdItems: ReimbursementItem[] = [];
    const baseOrder = allItems.length > 0 ? Math.max(...allItems.map((i) => i.sortOrder)) + 1 : 1;
    const nowTs = Date.now();
    const detectedConflicts: DuplicateConflict[] = [];

    for (let idx = 0; idx < validFiles.length; idx++) {
      const entry = validFiles[idx];
      const dims = await getImageDimensions(entry.blob);
      const fallbackDate = formatDateFromTimestamp(entry.lastModified || nowTs);
      const item: ReimbursementItem = {
        id: `item-${nowTs}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        projectId: currentProjectId,
        applicant: activeApplicant,
        date: fallbackDate,
        amount: 0,
        people: activeApplicant,
        note: '',
        imageBlob: entry.blob,
        imageMime: entry.mime,
        imageWidth: dims.width,
        imageHeight: dims.height,
        ocrStatus: 'processing',
        createdAt: nowTs + idx,
        sortOrder: baseOrder + idx,
      };
      await saveItem(item);
      createdItems.push(item);
    }

    const withNew = [...createdItems.slice().reverse(), ...allItemsRef.current];
    allItemsRef.current = withNew;
    setAllItems(withNew);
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
        const nextAll = allItemsRef.current.map((x) => (x.id === updated.id ? updated : x));
        allItemsRef.current = nextAll;
        setAllItems(nextAll);

        // Duplicate check: same project + same applicant + same date + same amount (> 0)
        if (updated.date && updated.amount > 0) {
          const scopeAsc = nextAll
            .filter((x) => x.projectId === currentProjectId && x.applicant === activeApplicant)
            .sort((a, b) => a.createdAt - b.createdAt || a.sortOrder - b.sortOrder);
          const matchIdx = scopeAsc.findIndex(
            (x) =>
              x.id !== updated.id &&
              x.date === updated.date &&
              x.amount > 0 &&
              x.amount.toFixed(2) === updated.amount.toFixed(2)
          );
          const newIdx = scopeAsc.findIndex((x) => x.id === updated.id);
          if (matchIdx >= 0 && newIdx >= 0) {
            detectedConflicts.push({
              newItem: updated,
              newNumber: newIdx + 1,
              existingItem: scopeAsc[matchIdx],
              existingNumber: matchIdx + 1,
            });
          }
        }
      } catch {
        const failed: ReimbursementItem = { ...target, ocrStatus: 'error' };
        await saveItem(failed);
        setAllItems((prev) => prev.map((x) => (x.id === failed.id ? failed : x)));
      }
    }

    setOcrBanner(null);
    if (detectedConflicts.length > 0) {
      setDuplicateQueue((prev) => [...prev, ...detectedConflicts]);
    } else {
      showToast(`已完成 ${createdItems.length} 张凭证识别，请核对金额与日期`);
    }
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

  const handleDeleteDuplicate = async (itemId: string) => {
    await deleteItem(itemId);
    setAllItems((prev) => prev.filter((x) => x.id !== itemId));
    setDuplicateQueue((prev) => prev.filter((c) => c.newItem.id !== itemId));
    showToast('已删除重复上传的记录');
  };

  const handleKeepDuplicate = (itemId: string) => {
    setDuplicateQueue((prev) => prev.filter((c) => c.newItem.id !== itemId));
    showToast('已保留两笔记录');
  };

  const handleExportSingle = async () => {
    const activeApplicant = ensureApplicantReady();
    if (!activeApplicant) return;
    if (currentItems.length === 0) {
      showToast('当前项目夹下还没有报销记录');
      return;
    }
    const zeroCount = currentItems.filter((x) => !x.amount || x.amount <= 0).length;
    if (
      zeroCount > 0 &&
      !window.confirm(`当前有 ${zeroCount} 笔记录金额为 0，确认仍要继续导出吗？`)
    ) {
      return;
    }
    setExporting(true);
    try {
      // Export in ascending upload order (1, 2, 3, 4, 5) matching mobile numbers 01..05
      const ascItems = [...currentItems].sort(
        (a, b) => a.createdAt - b.createdAt || a.sortOrder - b.sortOrder
      );
      const { blob, fileName, skippedImages } = await exportSingleApplicantExcel(
        activeApplicant,
        ascItems,
        currentProjectName
      );
      const outcome = await shareOrDownloadExcel(
        blob,
        fileName,
        `${currentProjectName}｜${activeApplicant}的餐费报销明细表`
      );
      if (skippedImages > 0) {
        showToast(`已导出报销表，其中 ${skippedImages} 张旧原图已失效，建议重新上传`);
      } else if (outcome === 'shared') {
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
      {/* Top Brand Bar */}
      <header className="safe-top sticky top-0 z-30 border-b border-[var(--line-soft)] bg-[var(--bg-glass)] backdrop-blur-md">
        <div className="flex items-center justify-between gap-2 px-6 py-2.5">
          <div className="inline-flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium text-[var(--ink-secondary)]">
            <img
              src={`${import.meta.env.BASE_URL}assets/kingkong-logo.png`}
              alt="KINGKONG"
              className="brand-logo h-[19px] w-[19px] shrink-0"
            />
            <strong className="shrink-0 text-[11.5px] font-bold tracking-[0.02em] text-[var(--ink-primary)]">
              KINGKONG
            </strong>
            <span className="inline-block h-[11px] w-[1px] shrink-0 bg-[var(--line-hair)]" />
            <span className="whitespace-nowrap">
              {activeTab === 'personal' ? '餐费报销' : '汇总大表'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              aria-label={theme === 'dark' ? '切换浅色模式' : '切换暗黑模式'}
              title={theme === 'dark' ? '切换浅色模式' : '切换暗黑模式'}
              className="inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[var(--ink-secondary)] transition hover:bg-[var(--blue-wash)] hover:text-[var(--blue-primary)] active:scale-95"
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-[var(--blue-primary)]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setInstallOpen(true)}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--blue-wash)] hover:text-[var(--blue-primary)] active:scale-95"
            >
              <Smartphone className="h-3 w-3 text-[var(--blue-primary)]" />
              存到主屏
            </button>
          </div>
        </div>

        {/* Project Folder Switcher Strip */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--line-soft)] bg-[var(--bg-surface-soft)] px-6 py-2">
          <button
            type="button"
            onClick={() => setProjectModalOpen(true)}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-[var(--bg-phone)] px-3 py-1 text-[12px] font-semibold text-[var(--ink-primary)] ring-1 ring-[var(--line-hair)] transition hover:ring-[var(--blue-primary)] active:scale-[0.98]"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--blue-primary)]" />
            <span className="max-w-[168px] truncate">{currentProjectName}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
          </button>

          <button
            type="button"
            onClick={() => setProjectModalOpen(true)}
            className="shrink-0 whitespace-nowrap text-[11px] font-medium text-[var(--blue-primary)]"
          >
            切换 / 新建项目夹
          </button>
        </div>

        {/* Manual Update Reminder Banner */}
        {needUpdate && (
          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-update)] bg-[var(--bg-update)] px-6 py-2">
            <span className="text-[11.5px] font-medium text-[var(--blue-deep)]">
              发现新版本，点击刷新即可使用最新功能
            </span>
            <button
              type="button"
              onClick={() => updateSwRef.current?.(true)}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#1677FF] px-3 py-1 text-[11px] font-semibold text-white active:bg-[#0958D9]"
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
          <div className="flex flex-1 flex-col items-center justify-center py-24 text-[var(--ink-muted)]">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--blue-primary)]" />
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

            {/* Asymmetric Hero */}
            <section className="relative overflow-hidden border-b border-[var(--line-hair)] px-6 py-4">
              <div className="hero-dark-glow pointer-events-none absolute inset-0 z-0" />

              <div className="relative z-10 max-w-[232px]">
                <div className="mb-3 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--blue-wash)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--blue-primary)]">
                  <span className="live-dot" />
                  {ocrBanner ? `正在识别 · ${ocrBanner.progress}%` : '随时可录票'}
                </div>

                <div className="flex items-baseline gap-0.5 leading-none">
                  <span className="mr-0.5 text-[20px] font-semibold text-[var(--blue-primary)]">
                    ¥
                  </span>
                  <strong className="text-[36px] font-semibold tracking-[-0.04em] text-[var(--ink-primary)]">
                    {formattedTotal}
                  </strong>
                </div>

                <div className="mt-1.5 text-[12px] font-medium text-[var(--blue-primary)]">
                  {currentItems.length} 笔明细 · {photoCount} 张高清原图
                </div>

                <div className="mt-2.5 truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                  {trimmedApplicant ? `申请人：${trimmedApplicant}` : '请先在下方填写申请人'}
                </div>
                <p className="mt-1 text-[11px] leading-[1.45] text-[var(--ink-muted)]">
                  记录自动保存在本机，导出后可发给财务汇总
                </p>
              </div>

              <div className="hero-dining-visual hero-visual-mask pointer-events-none absolute top-[10px] right-[-56px] z-0 h-[210px] w-[210px]">
                <img
                  src={`${import.meta.env.BASE_URL}assets/dining-3d.jpeg`}
                  alt=""
                  aria-hidden="true"
                  className="model-img h-full w-full object-contain"
                />
              </div>
            </section>

            {/* 1fr 1fr Hairline Split: Applicant & Capture */}
            <section className="grid grid-cols-2 border-b border-[var(--line-hair)] px-6 py-4">
              {/* Left: Applicant */}
              <div className="flex flex-col justify-between border-r border-[var(--line-soft)] pr-3.5">
                <span className="text-[11px] font-medium text-[var(--ink-muted)]">报销申请人</span>
                <input
                  type="text"
                  list="saved-applicants-list"
                  placeholder="输入姓名（必填）"
                  value={applicant}
                  onChange={(e) => handleApplicantChange(e.target.value, false)}
                  onBlur={(e) => handleApplicantChange(e.target.value, true)}
                  className="my-2 w-full rounded-lg bg-[var(--bg-surface)] px-2.5 py-2 text-[13.5px] font-semibold text-[var(--ink-primary)] outline-none ring-1 ring-[var(--line-hair)] placeholder:font-normal placeholder:text-[var(--ink-muted)] focus:bg-[var(--bg-phone)] focus:ring-[var(--blue-primary)]"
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
                        className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-medium transition ${
                          trimmedApplicant === name
                            ? 'bg-[#1677FF] text-white'
                            : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--blue-primary)]'
                        }`}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="text-[10.5px] text-[var(--ink-muted)]">自动带入表头与人员列</span>
                )}
              </div>

              {/* Right: Capture Actions (Layout B: 3 equal-sized buttons) */}
              <div className="flex flex-col justify-between pl-3.5">
                <span className="text-[11px] font-medium text-[var(--ink-muted)]">录入凭证</span>

                <div className="my-2 grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={handleAddManualItem}
                    className="flex flex-col items-center justify-center gap-1 whitespace-nowrap rounded-[11px] bg-[var(--bg-surface)] py-2 text-[11px] font-semibold text-[var(--ink-secondary)] ring-1 ring-[var(--line-hair)] transition hover:text-[var(--blue-primary)] active:scale-[0.97]"
                  >
                    <Plus className="h-4 w-4 text-[var(--blue-primary)]" />
                    手动
                  </button>
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="flex flex-col items-center justify-center gap-1 whitespace-nowrap rounded-[11px] bg-[#1677FF] py-2 text-[11px] font-medium text-white transition hover:bg-[#0958D9] active:scale-[0.97]"
                  >
                    <Camera className="h-4 w-4" />
                    拍照
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="flex flex-col items-center justify-center gap-1 whitespace-nowrap rounded-[11px] bg-[var(--blue-wash)] py-2 text-[11px] font-semibold text-[var(--blue-primary)] transition hover:bg-[var(--blue-wash-hover)] active:scale-[0.97]"
                  >
                    <Images className="h-4 w-4" />
                    相册
                  </button>
                </div>

                <span className="text-[10.5px] text-[var(--ink-muted)]">支持多选批量识图</span>
              </div>
            </section>

            {/* Progress Strip */}
            {ocrBanner && (
              <section className="border-b border-[var(--line-hair)] bg-[var(--blue-wash)] px-6 py-3">
                <div className="mb-1.5 flex items-center justify-between text-[11.5px] font-medium text-[var(--ink-primary)]">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--blue-primary)]" />
                    {ocrBanner.text}
                  </span>
                  <span className="font-semibold text-[var(--blue-primary)]">
                    {ocrBanner.progress}%
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--blue-wash)]">
                  <div
                    className="dock-bar-fill h-full rounded-full transition-all duration-200"
                    style={{ width: `${Math.max(8, ocrBanner.progress)}%` }}
                  />
                </div>
              </section>
            )}

            {/* Receipt List (Newest on top, ascending numbers 05 -> 04 -> ... -> 01) */}
            {currentItems.length === 0 ? (
              <section className="flex flex-1 flex-col items-center justify-center px-8 py-12 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--blue-wash)] text-[var(--blue-primary)]">
                  <ReceiptText className="h-5 w-5" />
                </div>
                <p className="mt-3 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  {trimmedApplicant ? '暂无餐费凭证' : '先填写左侧「申请人」姓名'}
                </p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--ink-muted)]">
                  点击「拍照」或「相册」选图，自动识别金额与日期，导出表格时自动附带高清原图。
                </p>
              </section>
            ) : (
              <div>
                <div className="flex items-center justify-between border-b border-[var(--line-soft)] bg-[var(--bg-surface-soft)] px-6 py-2">
                  <span className="text-[11px] font-medium text-[var(--ink-muted)]">
                    报销明细（共 {currentItems.length} 笔）
                  </span>
                  <button
                    type="button"
                    onClick={handleClearCurrent}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium text-[var(--ink-muted)] transition hover:text-rose-500"
                  >
                    <Trash2 className="h-3 w-3" />
                    清空当前
                  </button>
                </div>

                {currentItems.map((item, idx) => (
                  <ReceiptCard
                    key={item.id}
                    item={item}
                    displayNumber={currentItems.length - idx}
                    isDuplicate={duplicateIdSet.has(item.id)}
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
                className="dock-watermark-img pointer-events-none absolute right-3 bottom-2 h-[72px] w-[72px] select-none"
              />

              <div className="relative z-10 flex items-center justify-between gap-2 text-[11.5px]">
                <strong className="truncate text-[12.5px] font-semibold text-[var(--ink-primary)]">
                  {currentProjectName} · 单人报销导出
                </strong>
                <span className="shrink-0 whitespace-nowrap text-[var(--ink-secondary)]">
                  {trimmedApplicant || '未填申请人'}
                </span>
              </div>

              <div className="relative z-10 mt-3 flex items-center gap-3.5">
                <div className="flex flex-1 flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[var(--ink-secondary)]">
                    <span>小写金额合计</span>
                    <strong className="font-semibold text-[var(--ink-primary)]">
                      ¥{formattedTotal}
                    </strong>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--blue-wash)]">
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
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[11px] bg-[#1677FF] px-4 py-2.5 text-[12.5px] font-medium text-white transition hover:bg-[#0958D9] active:scale-[0.98] disabled:opacity-40"
                >
                  {exporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  导出 / 分享
                </button>
              </div>

              <div className="relative z-10 mt-3 flex items-center justify-between gap-2 text-[10.5px] text-[var(--ink-muted)]">
                <span>右侧横向排图 · 保留高清原图</span>
                <span className="shrink-0 whitespace-nowrap">按 1～{Math.max(1, currentItems.length)} 顺序导出</span>
              </div>
            </section>
          </div>
        ) : (
          <SummaryTab projectName={currentProjectName} projectLocalItems={projectItems} />
        )}
      </main>

      {/* Flat Bottom Tab Bar */}
      <nav
        aria-label="底部导航"
        className="safe-bottom fixed right-0 bottom-0 left-0 z-30 mx-auto w-full max-w-[430px] border-t border-[var(--line-soft)] bg-[var(--bg-glass)] backdrop-blur-md sm:sticky sm:bottom-0"
      >
        <div className="flex h-[60px] items-center px-3.5">
          <button
            type="button"
            onClick={() => setActiveTab('personal')}
            className={`flex flex-1 flex-col items-center justify-center gap-1 text-[10px] font-medium transition ${
              activeTab === 'personal' ? 'text-[var(--blue-primary)]' : 'text-[var(--ink-muted)]'
            }`}
          >
            <ReceiptText
              className="h-[18px] w-[18px]"
              strokeWidth={activeTab === 'personal' ? 2 : 1.8}
            />
            <span>个人报销</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('summary')}
            className={`flex flex-1 flex-col items-center justify-center gap-1 text-[10px] font-medium transition ${
              activeTab === 'summary' ? 'text-[var(--blue-primary)]' : 'text-[var(--ink-muted)]'
            }`}
          >
            <Layers
              className="h-[18px] w-[18px]"
              strokeWidth={activeTab === 'summary' ? 2 : 1.8}
            />
            <span>汇总大表</span>
          </button>
        </div>
      </nav>

      {/* Toast */}
      {toast && (
        <div className="fixed right-4 bottom-20 left-4 z-50 mx-auto max-w-[340px] rounded-full bg-[#0B1220]/92 px-4 py-2 text-center text-[12px] font-medium text-white shadow-lg ring-1 ring-white/10 backdrop-blur-xs">
          {toast}
        </div>
      )}

      {/* Original Image Lightbox Modal */}
      {previewItem && previewUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/60 p-5 backdrop-blur-md"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="modal-animate flex max-h-[88dvh] w-full max-w-[390px] flex-col rounded-[28px] border border-[var(--line-hair)] bg-[var(--bg-modal)] p-5 shadow-[0_30px_70px_rgba(0,0,0,0.3)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--line-hair)] pb-3">
              <div className="flex items-center gap-2.5">
                <img
                  src={`${import.meta.env.BASE_URL}assets/kingkong-logo.png`}
                  alt="KINGKONG"
                  className="brand-logo h-[24px] w-[24px]"
                />
                <div>
                  <div className="text-[14px] font-semibold text-[var(--ink-primary)]">
                    原图凭证预览
                  </div>
                  <div className="text-[11px] text-[var(--ink-muted)]">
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
                className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[16px] text-[var(--ink-secondary)]"
              >
                ×
              </button>
            </div>

            <div className="my-3 flex flex-1 items-center justify-center overflow-auto rounded-2xl bg-[var(--bg-surface)] p-2">
              <img
                src={previewUrl}
                alt="原图凭证"
                className="max-h-[54dvh] max-w-full rounded-xl object-contain"
              />
            </div>

            {previewItem.ocrRawText && (
              <details className="rounded-xl bg-[var(--bg-surface)] px-3 py-2 text-[11.5px] text-[var(--ink-secondary)]">
                <summary className="cursor-pointer font-semibold text-[var(--ink-primary)]">
                  查看识别出的文字
                </summary>
                <pre className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap text-[11px] text-[var(--ink-secondary)]">
                  {previewItem.ocrRawText}
                </pre>
              </details>
            )}
          </div>
        </div>
      )}

      {/* Duplicate Alert Modal */}
      <DuplicateModal
        conflicts={duplicateQueue}
        onDeleteNew={handleDeleteDuplicate}
        onKeepBoth={handleKeepDuplicate}
      />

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
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
      />

      {/* Install Guide Modal */}
      <InstallGuideModal
        open={installOpen}
        onClose={() => setInstallOpen(false)}
        canPromptInstall={Boolean(deferredPrompt)}
        onTriggerInstall={handleTriggerInstall}
      />
    </div>
  );
}
