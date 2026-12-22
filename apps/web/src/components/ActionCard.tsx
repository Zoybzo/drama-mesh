import { useState } from 'react';
import { Check, CheckCircle2, Send } from 'lucide-react';
import type { ActionCard, ActionCardSubmission } from '@drama-mesh/shared';
import { cn } from '../lib/ui';

export interface ActionCardViewProps {
  card: ActionCard;
  submission?: ActionCardSubmission | null;
  disabled?: boolean;
  onSubmit: (submission: ActionCardSubmission, formattedSummary: string) => void;
}

/**
 * Formats a submitted ActionCard into a clean, natural Chinese user message so
 * both the persisted chat history and the LLM see exactly what was picked.
 */
export function formatActionCardSubmission(
  card: ActionCard,
  submission: ActionCardSubmission,
): string {
  const parts: string[] = [];
  for (const question of card.questions) {
    const selectedValue = submission.answers[question.id];
    if (!selectedValue) continue;
    const option = question.options.find((item) => item.value === selectedValue);
    parts.push(`${question.label}：${option ? option.label : selectedValue}`);
  }
  const note = submission.note?.trim();
  if (note) {
    parts.push(`补充：${note}`);
  }
  return parts.length > 0 ? parts.join('\n') : '我已确认以上信息';
}

/**
 * Jimeng-style embedded decision form card.
 * Supports single-select option cards per question, an optional note input,
 * and a locked 「已提交」 state after confirmation.
 */
export function ActionCardView({
  card,
  submission,
  disabled = false,
  onSubmit,
}: ActionCardViewProps) {
  const isSubmitted = Boolean(submission);
  const [answers, setAnswers] = useState<Record<string, string>>(() => {
    if (submission) return { ...submission.answers };
    const initial: Record<string, string> = {};
    for (const question of card.questions) {
      if (question.options[0]) initial[question.id] = question.options[0].value;
    }
    return initial;
  });
  const [note, setNote] = useState(() => submission?.note ?? '');

  const displayedAnswers = isSubmitted ? (submission?.answers ?? {}) : answers;
  const displayedNote = isSubmitted ? (submission?.note ?? '') : note;

  const canSubmit =
    !isSubmitted &&
    !disabled &&
    card.questions.every((question) => {
      const value = answers[question.id];
      return typeof value === 'string' && value.trim().length > 0;
    });

  const handleConfirm = () => {
    if (!canSubmit) return;
    const cleanedNote = note.trim();
    const payload: ActionCardSubmission = {
      answers: { ...answers },
      ...(cleanedNote ? { note: cleanedNote } : {}),
    };
    onSubmit(payload, formatActionCardSubmission(card, payload));
  };

  return (
    <div
      className={cn(
        'mt-2 rounded-[10px] border p-3 transition-colors',
        isSubmitted
          ? 'border-white/[0.07] bg-[#141416]'
          : 'border-[#D99B38]/30 bg-[#18181B]',
      )}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h4 className="text-[12px] font-semibold text-[#EAEAE6]">{card.title}</h4>
        {isSubmitted ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
            <CheckCircle2 className="h-3 w-3" />
            已提交
          </span>
        ) : (
          <span className="shrink-0 text-[10px] text-[#8E8E96]">点选后提交</span>
        )}
      </div>

      <div className="space-y-3">
        {card.questions.map((question, qIndex) => {
          const picked = displayedAnswers[question.id];
          return (
            <div key={question.id} className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#C8C8C4]">
                {qIndex + 1}. {question.label}
              </div>
              <div className="space-y-1.5" role="radiogroup" aria-label={question.label}>
                {question.options.map((option) => {
                  const selected = picked === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={isSubmitted || disabled}
                      onClick={() => {
                        if (isSubmitted || disabled) return;
                        setAnswers((prev) => ({ ...prev, [question.id]: option.value }));
                      }}
                      className={cn(
                        'flex w-full items-start gap-2 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                        selected
                          ? isSubmitted
                            ? 'border-[#D99B38]/35 bg-[#D99B38]/[0.07] text-[#EAEAE6]'
                            : 'border-[#D99B38]/75 bg-[#D99B38]/[0.12] text-[#EAEAE6]'
                          : isSubmitted
                            ? 'border-white/[0.04] bg-[#111113]/60 text-[#6E6E76]'
                            : 'border-white/[0.07] bg-[#111113] text-[#C8C8C4] hover:border-white/[0.16] hover:bg-[#1C1C1F]',
                        (isSubmitted || disabled) && 'cursor-default',
                      )}
                    >
                      <span
                        className={cn(
                          'mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border',
                          selected
                            ? 'border-[#D99B38] bg-[#D99B38] text-[#111113]'
                            : 'border-white/[0.2] bg-transparent',
                        )}
                      >
                        {selected ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11px] font-medium leading-4">
                          {option.label}
                        </span>
                        {option.description ? (
                          <span
                            className={cn(
                              'mt-0.5 block text-[10px] leading-4',
                              selected ? 'text-[#C8C8C4]' : 'text-[#7A7A82]',
                            )}
                          >
                            {option.description}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        {card.allowNote && (!isSubmitted || displayedNote) ? (
          <div className="space-y-1">
            <label className="block text-[10px] text-[#8E8E96]">
              有要补充或调整的吗（可留空）
            </label>
            {isSubmitted ? (
              <div className="rounded-[6px] border border-white/[0.05] bg-[#111113] px-2.5 py-1.5 text-[11px] leading-4 text-[#C8C8C4]">
                {displayedNote}
              </div>
            ) : (
              <textarea
                value={note}
                rows={2}
                maxLength={1000}
                disabled={disabled}
                onChange={(event) => setNote(event.target.value)}
                placeholder="例如：节奏再慢一点，或者保留原本的结尾…"
                className="w-full resize-none rounded-[6px] border border-white/[0.08] bg-[#111113] px-2.5 py-1.5 text-[11px] leading-4 text-[#EAEAE6] placeholder:text-[#5E5E66] outline-none transition focus:border-[#D99B38]/55"
              />
            )}
          </div>
        ) : null}
      </div>

      {!isSubmitted ? (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleConfirm}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[#D99B38] px-3 text-[11px] font-semibold text-[#111113] transition hover:bg-[#E5AA4A] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-3 w-3" />
            提交
          </button>
        </div>
      ) : null}
    </div>
  );
}
