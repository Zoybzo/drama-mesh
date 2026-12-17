import { ShieldAlert, X } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { cn, roleLabel } from '../lib/ui';

const ENTITY_LABEL: Record<string, string> = {
  project: '项目',
  episode: '分集',
  scene: '场次',
  shot: '镜头',
  asset: '资产',
  pin: '批注',
  review_pin: '批注',
};

export default function LockConflictModal() {
  const lockConflict = useStudioStore((state) => state.lockConflict);
  const resolveLockConflict = useStudioStore((state) => state.resolveLockConflict);
  const identity = useStudioStore((state) => state.identity);

  if (!lockConflict) return null;

  const isDirector = identity.role === 'director';
  const entityLabel = lockConflict.entityType
    ? (ENTITY_LABEL[lockConflict.entityType] ?? lockConflict.entityType)
    : '内容';
  const holderRoleLabel = lockConflict.holderRole ? roleLabel(lockConflict.holderRole as never) : null;

  return (
    <div
      className="modal-backdrop z-[70]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) resolveLockConflict(false);
      }}
    >
      <div className="modal-card w-full max-w-md" role="alertdialog" aria-modal="true">
        <div className="flex items-start gap-3 p-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-500/10 text-amber-300">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="eyebrow !text-[9px]">Soft Lock · 协作编辑保护</div>
            <h3 className="mt-1 text-sm font-bold text-white">
              该{entityLabel}正在被其他协作者编辑
            </h3>
            <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-studio-border-soft bg-black/25 px-3 py-2.5">
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-bold"
                style={{
                  borderColor: lockConflict.holderColor || '#f59e0b',
                  color: lockConflict.holderColor || '#f59e0b',
                  backgroundColor: `${lockConflict.holderColor || '#f59e0b'}22`,
                }}
              >
                {(lockConflict.holderName || '协').slice(0, 1)}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-100">
                  {lockConflict.holderName || '其他协作者'}
                  {holderRoleLabel ? (
                    <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                      {holderRoleLabel}
                    </span>
                  ) : null}
                </div>
                <div className="mt-0.5 text-[10px] leading-4 text-slate-500">
                  {lockConflict.message || '正在编辑中，请稍候重试。'}
                </div>
              </div>
            </div>
            <p className="mt-3 text-[11px] leading-5 text-slate-400">
              {isDirector
                ? '你拥有导演权限，可以强制接管编辑锁后继续提交。强制接管会通知正在编辑的协作者。'
                : '请等待对方完成编辑，或联系导演协助强制接管。'}{' '}
              你本次的修改尚未提交。
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-studio-border/80 bg-black/20 px-5 py-3">
          <button
            type="button"
            onClick={() => resolveLockConflict(false)}
            className="btn btn-secondary btn-sm"
          >
            <X className="h-3.5 w-3.5" />
            取消
          </button>
          {isDirector ? (
            <button
              type="button"
              onClick={() => resolveLockConflict(true)}
              className={cn('btn btn-primary btn-sm')}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              导演强制接管并提交
            </button>
          ) : (
            <button
              type="button"
              onClick={() => resolveLockConflict(false)}
              className="btn btn-primary btn-sm"
            >
              知道了
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
