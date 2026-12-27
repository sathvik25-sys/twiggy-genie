import { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldAlert, CheckCircle2, AlertCircle, Wrench } from 'lucide-react';
import type { ToolTraceEntry } from '@shared/types';

export function ToolTrace({ traces, streaming = false }: { traces: ToolTraceEntry[]; streaming?: boolean }) {
  const [open, setOpen] = useState(traces.some((t) => t.guardrail_blocked));
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (traces.length === 0) return null;

  const blockedCount = traces.filter((t) => t.guardrail_blocked).length;
  const totalMs = traces.reduce((s, t) => s + t.duration_ms, 0);

  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-[#EAE4DA] bg-[#FAF8F4]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12px] text-[#6D655B] transition hover:bg-[#F3EEE5]"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Wrench className="h-3.5 w-3.5 text-[#8E8579]" />
          <span className="font-medium text-[#3C352E]">
            {streaming ? 'Calling MCP tools…' : `${traces.length} MCP tool call${traces.length === 1 ? '' : 's'}`}
          </span>
          <span className="font-mono text-[11px] text-[#8E8579]">{totalMs}ms</span>
          {blockedCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FDECE8] px-2 py-0.5 text-[10px] font-semibold text-[#B53118]">
              <ShieldAlert className="h-3 w-3" />
              {blockedCount} guardrail block{blockedCount === 1 ? '' : 's'}
            </span>
          )}
        </div>
        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
      </button>

      {open && (
        <div className="divide-y divide-[#ECE6DC] border-t border-[#EAE4DA] bg-white">
          {traces.map((t) => {
            const isExp = expandedId === t.id;
            return (
              <div key={t.id} className="px-3 py-2 text-[12px]">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExp ? null : t.id)}
                  className="flex w-full items-start justify-between gap-2 text-left"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    {t.guardrail_blocked ? (
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#C83F1E]" />
                    ) : t.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1B7A4E]" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B4690E]" />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11.5px] font-medium text-[#1F1C18]">{t.tool}</span>
                        {t.guardrail_code && (
                          <span className="rounded bg-[#FDECE8] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#B53118]">
                            {t.guardrail_code}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[11.5px] text-[#6D655B]">{t.result_summary}</p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[10.5px] text-[#9A9185]">{t.duration_ms}ms</span>
                </button>
                {isExp && (
                  <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-[#FAF8F4] p-2 font-mono text-[10.5px] leading-relaxed text-[#4B443B]">
                    {JSON.stringify({ args: t.args, summary: t.result_summary }, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
