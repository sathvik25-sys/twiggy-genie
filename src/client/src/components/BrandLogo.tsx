import type { VegType } from '@shared/types';

export function BrandLogo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E24E2A] text-white shadow-sm shadow-[#E24E2A]/25">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 13a7 7 0 0 1 14 0" />
          <path d="M3 13h18" />
          <path d="M6 17h12" />
          <path d="M12 6V4" />
        </svg>
      </div>
      {!compact && (
        <div className="leading-none">
          <div className="font-display text-[19px] font-bold tracking-tight text-[#1F1C18]">Twiggy</div>
          <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#E24E2A]">
            with Genie
          </div>
        </div>
      )}
    </div>
  );
}

export function VegMark({ vegType, jain = false }: { vegType: VegType; jain?: boolean }) {
  const color =
    vegType === 'veg'
      ? { border: 'border-[#1B7A4E]', dot: 'bg-[#1B7A4E]' }
      : vegType === 'egg'
        ? { border: 'border-[#B4690E]', dot: 'bg-[#B4690E]' }
        : { border: 'border-[#C12F2F]', dot: 'bg-[#C12F2F]' };

  return (
    <span className="inline-flex items-center gap-1" title={jain ? 'Jain-friendly veg' : vegType}>
      <span className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${color.border}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${color.dot}`} />
      </span>
      {jain && (
        <span className="rounded bg-[#FFF3DC] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[#9A5B09]">
          Jain
        </span>
      )}
    </span>
  );
}

export function SpiceDots({ level }: { level: number }) {
  if (level <= 0) return <span className="text-[11px] text-[#8E8579]">No spice</span>;
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] text-[#6D655B]" title={`Spice level ${level}/5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={`h-1.5 w-1.5 rounded-full ${i <= level ? 'bg-[#E24E2A]' : 'bg-[#E6DFD3]'}`}
        />
      ))}
    </span>
  );
}

export function renderInlineMarkdown(text: string) {
  // Lightweight safe renderer for **bold** and inline code without dangerouslySetInnerHTML
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-[#1F1C18]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={idx} className="rounded bg-[#F2EDE4] px-1 py-0.5 font-mono text-[12px] text-[#4B443B]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}
