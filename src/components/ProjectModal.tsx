import { useState } from 'react';
import { Check, FolderOpen, Pencil, Plus, Trash2 } from 'lucide-react';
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
}: ProjectModalProps) {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/36 p-5 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="modal-animate flex max-h-[82dvh] w-full max-w-[380px] flex-col rounded-[28px] bg-white p-6 shadow-[0_30px_70px_rgba(11,18,32,0.2)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#EAEFF6] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[rgba(22,119,255,0.08)] text-[#1677FF]">
              <FolderOpen className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[15px] font-semibold text-[#0B1220]">项目夹管理</div>
              <div className="mt-0.5 text-[11.5px] text-[#8C98AC]">
                按不同拍摄项目分别记账与导出
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[#F7F9FC] text-[16px] text-[#4E5B70]"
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
            className="min-w-0 flex-1 rounded-xl bg-[#F7F9FC] px-3 py-2 text-[13px] font-medium text-[#0B1220] outline-none ring-1 ring-[#EAEFF6] placeholder:font-normal placeholder:text-[#8C98AC] focus:bg-white focus:ring-[#1677FF]"
          />
          <button
            type="button"
            disabled={!newName.trim()}
            onClick={handleCreate}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#1677FF] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#0958D9] active:scale-95 disabled:bg-[#CBD5E1]"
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
                    ? 'border-[#1677FF] bg-[#F4F8FF]'
                    : 'border-[#EAEFF6] bg-white hover:border-[#CBD5E1]'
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
                      className="min-w-0 flex-1 rounded-lg bg-white px-2.5 py-1.5 text-[13px] font-semibold text-[#0B1220] outline-none ring-1 ring-[#1677FF]"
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
                        <span className="truncate text-[13.5px] font-semibold text-[#0B1220]">
                          {proj.name}
                        </span>
                        {isActive && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-[#1677FF] px-2 py-0.5 text-[10px] font-semibold text-white">
                            <Check className="h-2.5 w-2.5" />
                            当前
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#8C98AC]">
                        {projItems.length} 笔明细 · 合计 ¥{total.toFixed(2)}
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => startRename(proj)}
                        aria-label="重命名项目"
                        className="rounded-lg p-1.5 text-[#8C98AC] hover:bg-white hover:text-[#1677FF]"
                        title="重命名"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDelete(proj.id)}
                          aria-label="删除项目"
                          className="rounded-lg p-1.5 text-[#8C98AC] hover:bg-rose-50 hover:text-rose-500"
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
      </div>
    </div>
  );
}
