import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { cn } from '../lib/ui';

export const PANEL_MIN_WIDTH = 280;
export const PANEL_MAX_WIDTH = 720;
export const PANEL_MAX_VIEWPORT_RATIO = 0.55;
export const PANEL_KEYBOARD_STEP = 16;

export interface ResizableRightPaneWidthOptions {
  storageKey: string;
  defaultWidth: number;
  minWidth?: number;
  maxWidth?: number;
  maxViewportRatio?: number;
}

export interface ResizableRightPaneWidth {
  width: number;
  isDragging: boolean;
  startResize: (event: ReactPointerEvent<HTMLDivElement>) => void;
  resetWidth: () => void;
  stepWidth: (delta: number) => void;
}

function clampWidth(
  value: number,
  minWidth: number,
  maxWidth: number,
  maxViewportRatio: number,
): number {
  const safeMin = Math.max(1, Math.min(minWidth, maxWidth));
  const safeMax = Math.max(safeMin, maxWidth);
  let upper = safeMax;
  if (
    typeof window !== 'undefined' &&
    Number.isFinite(window.innerWidth) &&
    window.innerWidth > 0
  ) {
    const viewportMax = Math.floor(window.innerWidth * maxViewportRatio);
    if (Number.isFinite(viewportMax) && viewportMax > 0) {
      upper = Math.max(safeMin, Math.min(safeMax, viewportMax));
    }
  }
  const numeric = Number.isFinite(value) ? value : safeMin;
  return Math.round(Math.min(upper, Math.max(safeMin, numeric)));
}

function readStoredWidth(
  storageKey: string,
  defaultWidth: number,
  minWidth: number,
  maxWidth: number,
  maxViewportRatio: number,
): number {
  const fallback = () => clampWidth(defaultWidth, minWidth, maxWidth, maxViewportRatio);
  if (typeof window === 'undefined') return fallback();
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(storageKey);
  } catch {
    return fallback();
  }
  if (raw == null || raw.trim() === '') return fallback();
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback();
  return clampWidth(parsed, minWidth, maxWidth, maxViewportRatio);
}

/**
 * Persisted, drag-resizable width for a right-hand AI panel.
 * Dragging the left edge leftwards widens the panel; rightwards narrows it.
 */
export function useResizableRightPaneWidth({
  storageKey,
  defaultWidth,
  minWidth = PANEL_MIN_WIDTH,
  maxWidth = PANEL_MAX_WIDTH,
  maxViewportRatio = PANEL_MAX_VIEWPORT_RATIO,
}: ResizableRightPaneWidthOptions): ResizableRightPaneWidth {
  const [width, setWidth] = useState<number>(() =>
    readStoredWidth(storageKey, defaultWidth, minWidth, maxWidth, maxViewportRatio),
  );
  const [isDragging, setIsDragging] = useState(false);
  const widthRef = useRef(width);
  widthRef.current = width;
  const cleanupRef = useRef<(() => void) | null>(null);

  const applyWidth = useCallback(
    (next: number) => {
      const clamped = clampWidth(next, minWidth, maxWidth, maxViewportRatio);
      widthRef.current = clamped;
      setWidth(clamped);
      return clamped;
    },
    [minWidth, maxWidth, maxViewportRatio],
  );

  const persistWidth = useCallback(
    (value: number) => {
      if (typeof window === 'undefined') return;
      try {
        window.localStorage.setItem(storageKey, String(Math.round(value)));
      } catch {
        /* localStorage unavailable (private mode / quota) — keep width in memory */
      }
    },
    [storageKey],
  );

  useEffect(() => {
    const handleWindowResize = () => {
      applyWidth(widthRef.current);
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, [applyWidth]);

  useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    },
    [],
  );

  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      cleanupRef.current?.();

      const startX = event.clientX;
      const startWidth = widthRef.current;
      const body = document.body;
      const previousUserSelect = body.style.userSelect;
      const previousCursor = body.style.cursor;
      const pointerId = event.pointerId;

      setIsDragging(true);
      body.style.userSelect = 'none';
      body.style.cursor = 'col-resize';

      const handleMove = (moveEvent: PointerEvent) => {
        if (pointerId !== undefined && moveEvent.pointerId !== pointerId) return;
        applyWidth(startWidth + (startX - moveEvent.clientX));
      };

      const finish = (persist: boolean) => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleCancel);
        body.style.userSelect = previousUserSelect;
        body.style.cursor = previousCursor;
        cleanupRef.current = null;
        setIsDragging(false);
        if (persist) persistWidth(widthRef.current);
      };

      const handleUp = (upEvent: PointerEvent) => {
        if (pointerId !== undefined && upEvent.pointerId !== pointerId) return;
        finish(true);
      };

      const handleCancel = (cancelEvent: PointerEvent) => {
        if (pointerId !== undefined && cancelEvent.pointerId !== pointerId) return;
        finish(true);
      };

      cleanupRef.current = () => finish(false);

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleCancel);
    },
    [applyWidth, persistWidth],
  );

  const resetWidth = useCallback(() => {
    const next = applyWidth(defaultWidth);
    persistWidth(next);
  }, [applyWidth, defaultWidth, persistWidth]);

  const stepWidth = useCallback(
    (delta: number) => {
      const next = applyWidth(widthRef.current + delta);
      persistWidth(next);
    },
    [applyWidth, persistWidth],
  );

  return { width, isDragging, startResize, resetWidth, stepWidth };
}

export interface PanelResizeHandleProps {
  width: number;
  minWidth?: number;
  maxWidth?: number;
  isDragging?: boolean;
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onReset: () => void;
  onStep: (delta: number) => void;
  className?: string;
}

/**
 * Left-edge drag handle for a right-hand AI panel.
 * Double-click resets to the default width; ArrowLeft widens, ArrowRight narrows.
 */
export function PanelResizeHandle({
  width,
  minWidth = PANEL_MIN_WIDTH,
  maxWidth = PANEL_MAX_WIDTH,
  isDragging = false,
  onResizeStart,
  onReset,
  onStep,
  className,
}: PanelResizeHandleProps) {
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onStep(PANEL_KEYBOARD_STEP);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onStep(-PANEL_KEYBOARD_STEP);
    }
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="拖动调整 AI 对话栏宽度"
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      title="左右拖动调整宽度 · 双击复位"
      onPointerDown={onResizeStart}
      onDoubleClick={onReset}
      onKeyDown={handleKeyDown}
      className={cn(
        'group absolute inset-y-0 -left-1 z-20 w-2.5 cursor-col-resize touch-none select-none outline-none',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 rounded-full transition-[background-color,box-shadow] duration-150',
          isDragging
            ? 'bg-[#D99B38] shadow-[0_0_8px_rgba(217,155,56,0.55)]'
            : 'bg-transparent group-hover:bg-[#D99B38]/65 group-focus-visible:bg-[#D99B38]/65',
        )}
      />
    </div>
  );
}
