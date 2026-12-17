import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, Save, X } from 'lucide-react';
import {
  ASPECT_RATIOS,
  VISUAL_STYLES,
  type AspectRatio,
  type ProjectSummary,
  type UpdateProjectInput,
} from '@drama-mesh/shared';
import { useStudioStore } from '../store/useStudioStore';
import { cn } from '../lib/ui';

const GENRE_SUGGESTIONS = ['都市异能', '悬疑罪案', '古装权谋', '甜宠逆袭', '科幻末日', '玄幻修仙'];

export default function ProjectEditModal({
  project,
  onClose,
}: {
  project: ProjectSummary | null;
  onClose: () => void;
}) {
  const updateProject = useStudioStore((state) => state.updateProject);
  const [title, setTitle] = useState(project?.title ?? '');
  const [logline, setLogline] = useState(project?.logline ?? '');
  const [genre, setGenre] = useState(project?.genre ?? '短剧');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(project?.aspectRatio ?? '9:16');
  const [visualStyle, setVisualStyle] = useState(project?.visualStyle ?? VISUAL_STYLES[0].value);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    setTitle(project?.title ?? '');
    setLogline(project?.logline ?? '');
    setGenre(project?.genre ?? '短剧');
    setAspectRatio(project?.aspectRatio ?? '9:16');
    setVisualStyle(project?.visualStyle ?? VISUAL_STYLES[0].value);
    setFormError('');
  }, [project]);

  useEffect(() => {
    if (!project) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, project, submitting]);

  if (!project) return null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setFormError('剧名不能为空');
      return;
    }
    setFormError('');
    setSubmitting(true);
    const input: UpdateProjectInput = {
      title: trimmed,
      logline: logline.trim(),
      genre: genre.trim() || '短剧',
      aspectRatio,
      visualStyle,
    };
    const updated = await updateProject(project.id, input);
    setSubmitting(false);
    if (updated) onClose();
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="modal-card flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="编辑短剧项目"
      >
        <div className="flex items-center justify-between border-b border-studio-border-soft px-5 py-3.5">
          <div>
            <div className="eyebrow !text-[9px]">Edit Production</div>
            <h3 className="mt-0.5 text-sm font-bold text-white">编辑项目信息</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="btn btn-ghost !p-1.5 text-slate-400"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">短剧剧名</label>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={60}
              autoFocus
              placeholder="例如：雨夜霓虹"
              className="studio-input"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">一句话梗概 Logline</label>
            <textarea
              value={logline}
              onChange={(event) => setLogline(event.target.value)}
              rows={1}
              maxLength={240}
              placeholder="用一句话说清主角、目标与反转"
              className="studio-input min-h-[76px] resize-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">题材类型</label>
            <input
              value={genre}
              onChange={(event) => setGenre(event.target.value)}
              maxLength={30}
              className="studio-input"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {GENRE_SUGGESTIONS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setGenre(item)}
                  className={cn(
                    'chip transition hover:border-amber-400/40',
                    genre === item && 'border-amber-400/50 bg-amber-400/10 text-amber-200',
                  )}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">画幅比例</label>
            <div className="grid grid-cols-3 gap-2">
              {ASPECT_RATIOS.map((option) => {
                const active = aspectRatio === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setAspectRatio(option.value)}
                    className={cn(
                      'rounded-xl border px-3 py-2.5 text-left transition',
                      active
                        ? 'border-amber-400/50 bg-amber-400/10 text-amber-100'
                        : 'border-studio-border bg-black/20 text-slate-300 hover:border-slate-500/60',
                    )}
                  >
                    <div className="timecode text-xs font-bold">{option.value}</div>
                    <div className="mt-0.5 text-[10px] text-slate-500">{option.label}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">视觉风格</label>
            <div className="grid gap-2 sm:grid-cols-2">
              {VISUAL_STYLES.map((style) => {
                const active = visualStyle === style.value;
                return (
                  <button
                    key={style.value}
                    type="button"
                    onClick={() => setVisualStyle(style.value)}
                    className={cn(
                      'rounded-xl border px-3 py-2 text-left transition',
                      active
                        ? 'border-amber-400/50 bg-amber-400/10'
                        : 'border-studio-border bg-black/20 hover:border-slate-500/60',
                    )}
                  >
                    <div
                      className={cn(
                        'text-xs font-semibold',
                        active ? 'text-amber-100' : 'text-slate-200',
                      )}
                    >
                      {style.label}
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-slate-500">{style.description}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {formError ? (
            <p className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {formError}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-studio-border/80 bg-black/20 px-5 py-3">
          <button type="button" onClick={onClose} disabled={submitting} className="btn btn-secondary btn-sm">
            取消
          </button>
          <button type="submit" disabled={submitting} className="btn btn-primary btn-sm">
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {submitting ? '保存中…' : '保存修改'}
          </button>
        </div>
      </form>
    </div>
  );
}
