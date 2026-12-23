import { useRef, useState } from 'react';
import {
  Check,
  Download,
  FolderOpen,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ProjectFolder, ReimbursementItem } from '../types';

interface ProjectModalProps {
  open: boolean;
  onClose: () => void;
  projects: ProjectFolder[];
  currentProjectId: string;
  allItems: ReimbursementItem[];
  onSelect: (projectId: string) => void;
  onCreate: (name: string) => void;
  onRename: (projectId: string, newName: string) => void;
  onDelete: (projectId: string) => void;
  onExportBackup: () => Promise<void>;
  onImportBackup: (file: File) => Promise<void>;
}

export function ProjectModal({
  open,
  onClose,
  projects,
  currentProjectId,
  allItems,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  onExportBackup,
  onImportBackup,
}: ProjectModalProps) {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [backupBusy, setBackupBusy] = useState<'export' | 'import' | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const handleCreate = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreate(trimmed);
    setNewName('');
  };

  const startRename = (proj: ProjectFolder) => {
    setEditingId(proj.id);
    setEditingName(proj.name);
  };

  const commitRename = (projectId: string) => {
    const trimmed = editingName.trim();
    if (trimmed) {
      onRename(projectId, trimmed);
    }
    setEditingId(null);
    setEditingName('');
  };

  const handleExportClick = async () => {
    setBackupBusy('export');
    try {
      await onExportBackup();
    } finally {
      setBackupBusy(null);
    }
  };

  const handleImportChange = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setBackupBusy('import');
    try {
      await onImportBackup(file);
    } finally {
      setBackupBusy(null);
      if (backupInputRef.current) {
        backupInputRef.current.value = '';
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/45 p-5 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="modal-animate flex max-h-[85dvh] w-full max-w-[380px] flex-col rounded-[28px] border border-[var(--line-hair)] bg-[var(--bg-modal)] p-6 shadow-[0_30px_70px_rgba(0,0,0,0.28)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--line-hair)] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--blue-wash)] text-[var(--blue-primary)]">
              <FolderOpen className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[15px] font-semibold text-[var(--ink-primary)]">项目夹管理</div>
              <div className="mt-0.5 text-[11.5px] text-[var(--ink-muted)]">
                按不同拍摄项目分别记账与导出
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

        {/* Create new project */}
        <div className="mt-4 flex items-center gap-2">
          <input
            type="text"
            placeholder="输入新项目名称（如：香港外景）"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreate();
            }}
            className="min-w-0 flex-1 rounded-xl bg-[var(--bg-surface)] px-3 py-2 text-[13px] font-medium text-[var(--ink-primary)] outline-none ring-1 ring-[var(--line-hair)] placeholder:font-normal placeholder:text-[var(--ink-muted)] focus:bg-[var(--bg-phone)] focus:ring-[var(--blue-primary)]"
          />
          <button
            type="button"
            disabled={!newName.trim()}
            onClick={handleCreate}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#1677FF] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#0958D9] active:scale-95 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            新建
          </button>
        </div>

        {/* Project list */}
        <div className="mt-4 flex-1 space-y-2 overflow-y-auto pr-0.5">
          {projects.map((proj) => {
            const projItems = allItems.filter((i) => i.projectId === proj.id);
            const total =
              Math.round(projItems.reduce((s, x) => s + (Number(x.amount) || 0), 0) * 100) / 100;
            const isActive = proj.id === currentProjectId;
            const isEditing = editingId === proj.id;

            return (
              <div
                key={proj.id}
                className={`rounded-2xl border px-3.5 py-2.5 transition ${
                  isActive
                    ? 'border-[var(--blue-primary)] bg-[var(--blue-wash)]'
                    : 'border-[var(--line-hair)] bg-[var(--bg-phone)]'
                }`}
              >
                {isEditing ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={editingName}
                      autoFocus
                      onChange={(e) => setEditingName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(proj.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      className="min-w-0 flex-1 rounded-lg bg-[var(--bg-phone)] px-2.5 py-1.5 text-[13px] font-semibold text-[var(--ink-primary)] outline-none ring-1 ring-[var(--blue-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => commitRename(proj.id)}
                      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-lg bg-[#1677FF] px-2.5 py-1.5 text-[11.5px] font-semibold text-white"
                    >
                      保存
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(proj.id);
                        onClose();
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13.5px] font-semibold text-[var(--ink-primary)]">
                          {proj.name}
                        </span>
                        {isActive && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-[#1677FF] px-2 py-0.5 text-[10px] font-semibold text-white">
                            <Check className="h-2.5 w-2.5" />
                            当前
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                        {projItems.length} 笔明细 · 合计 ¥{total.toFixed(2)}
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => startRename(proj)}
                        aria-label="重命名项目"
                        className="rounded-lg p-1.5 text-[var(--ink-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--blue-primary)]"
                        title="重命名"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDelete(proj.id)}
                          aria-label="删除项目"
                          className="rounded-lg p-1.5 text-[var(--ink-muted)] hover:bg-rose-500/10 hover:text-rose-500"
                          title="删除项目"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Phone Switch Backup & Restore Footer */}
        <div className="mt-4 border-t border-[var(--line-hair)] pt-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[var(--ink-primary)]">
              换机备份与恢复
            </span>
            <span className="text-[10.5px] text-[var(--ink-muted)]">
              含全部项目与高清原图
            </span>
          </div>

          <input
            ref={backupInputRef}
            type="file"
            accept=".kkbackup,application/octet-stream"
            onChange={(e) => handleImportChange(e.target.files)}
            className="hidden"
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={backupBusy !== null || allItems.length === 0}
              onClick={handleExportClick}
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--blue-wash)] py-2.5 text-[12px] font-semibold text-[var(--blue-primary)] transition hover:bg-[var(--blue-wash-hover)] active:scale-[0.98] disabled:opacity-40"
            >
              {backupBusy === 'export' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              导出全部备份
            </button>

            <button
              type="button"
              disabled={backupBusy !== null}
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--bg-surface)] py-2.5 text-[12px] font-semibold text-[var(--ink-secondary)] ring-1 ring-[var(--line-hair)] transition hover:text-[var(--blue-primary)] active:scale-[0.98] disabled:opacity-40"
            >
              {backupBusy === 'import' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              从备份恢复
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
