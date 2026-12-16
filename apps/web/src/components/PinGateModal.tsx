import { useEffect, useRef, useState, type FormEvent } from 'react';
import { KeyRound, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { cn } from '../lib/ui';

export default function PinGateModal() {
  const pinModalOpen = useStudioStore((state) => state.pinModalOpen);
  const pinError = useStudioStore((state) => state.pinError);
  const pinSubmitting = useStudioStore((state) => state.pinSubmitting);
  const verifyRoomPin = useStudioStore((state) => state.verifyRoomPin);
  const identity = useStudioStore((state) => state.identity);

  const [pin, setPin] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (pinModalOpen) {
      setPin('');
      window.setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [pinModalOpen]);

  if (!pinModalOpen) return null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{4,8}$/.test(pin)) return;
    await verifyRoomPin(pin);
  };

  return (
    <div className="modal-backdrop z-[80]" role="dialog" aria-modal="true" aria-label="房间 PIN 验证">
      <div className="modal-card max-w-md overflow-hidden">
        <div className="relative border-b border-studio-border/80 px-6 pt-6 pb-5">
          <div className="pointer-events-none absolute -top-20 left-1/2 h-40 w-72 -translate-x-1/2 rounded-full bg-amber-500/15 blur-3xl" />
          <div className="relative flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-400/40 bg-amber-400/10 text-amber-300 shadow-[0_0_30px_-8px_rgba(245,158,11,0.6)]">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <p className="eyebrow text-amber-300/90">Private Screening Room</p>
              <h2 className="mt-1 text-lg font-bold tracking-tight text-white">该剧组房间已开启 PIN 门禁</h2>
              <p className="mt-1.5 text-xs leading-5 text-slate-400">
                请输入导演设置的 4–8 位数字 PIN 码以解锁项目与实时协作。验证通过后本设备会自动记住。
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
          <div>
            <label className="studio-label" htmlFor="room-pin-input">
              房间 PIN 码
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                ref={inputRef}
                id="room-pin-input"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                value={pin}
                onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="••••"
                className="studio-input timecode h-11 !pl-9 text-center text-lg tracking-[0.5em]"
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
              <span>仅接受 4–8 位数字</span>
              <span className="timecode">{pin.length}/8</span>
            </div>
          </div>

          {pinError ? (
            <div className="flex items-start gap-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs leading-5 text-rose-200">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{pinError}</span>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={!/^\d{4,8}$/.test(pin) || pinSubmitting}
            className={cn('btn btn-primary w-full !py-2.5')}
          >
            {pinSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                正在校验 PIN…
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" />
                解锁剧组房间
              </>
            )}
          </button>

          <div className="flex items-center justify-between rounded-lg border border-studio-border-soft bg-black/20 px-3 py-2 text-[11px] text-slate-500">
            <span>
              本机身份：<span className="text-slate-300">{identity.name}</span>
            </span>
            <span>请向导演索取房间 PIN</span>
          </div>
        </form>
      </div>
    </div>
  );
}
