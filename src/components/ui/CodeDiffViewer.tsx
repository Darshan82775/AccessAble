import { cn } from '@/lib/utils';

interface CodeDiffViewerProps {
  filePath?: string;
  originalSource: string;
  proposedSource: string;
  mode?: 'split' | 'unified';
}

interface DiffLine {
  kind: 'context' | 'removed' | 'added';
  lineNum: number;
  text: string;
}

function buildLines(source: string, kind: 'removed' | 'added' | 'context'): DiffLine[] {
  if (!source) return [];
  return source.split('\n').map((text, index) => ({
    kind,
    lineNum: index + 1,
    text,
  }));
}

export function CodeDiffViewer({
  filePath,
  originalSource,
  proposedSource,
  mode = 'split',
}: CodeDiffViewerProps) {
  const originalLines = buildLines(originalSource, 'removed');
  const proposedLines = buildLines(proposedSource, 'added');

  if (mode === 'unified') {
    const unified: DiffLine[] = [
      ...originalLines,
      ...proposedLines,
    ];
    return (
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#060913]">
        {filePath && (
          <div className="border-b border-slate-800 bg-[#0B1020] px-4 py-2 font-mono text-xs text-slate-300">
            {filePath}
          </div>
        )}
        <div className="overflow-x-auto p-3 font-mono text-xs leading-6">
          {unified.map((line, idx) => (
            <div
              key={`${line.kind}-${idx}`}
              className={cn(
                'flex gap-3 rounded px-2',
                line.kind === 'removed' && 'bg-rose-500/10 text-rose-200',
                line.kind === 'added' && 'bg-emerald-500/10 text-emerald-200',
              )}
            >
              <span className="w-8 shrink-0 select-none text-right text-slate-500">
                {line.lineNum}
              </span>
              <span className="w-4 shrink-0 select-none font-semibold">
                {line.kind === 'removed' ? '-' : line.kind === 'added' ? '+' : ' '}
              </span>
              <pre className="whitespace-pre">{line.text}</pre>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-slate-800 bg-[#060913] lg:grid-cols-2">
      <div className="border-b border-slate-800 lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between border-b border-slate-800 bg-[#0B1020] px-4 py-2">
          <span className="font-mono text-xs text-slate-300">
            Original Source{filePath ? ` — ${filePath}` : ''}
          </span>
          <span className="text-[11px] font-medium text-rose-300">Current</span>
        </div>
        <div className="overflow-x-auto p-3 font-mono text-xs leading-6">
          {originalLines.map((line) => (
            <div key={`orig-${line.lineNum}`} className="flex gap-3 rounded px-2 hover:bg-rose-500/10">
              <span className="w-7 shrink-0 select-none text-right text-slate-500">
                {line.lineNum}
              </span>
              <pre className="whitespace-pre text-slate-200">{line.text}</pre>
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between border-b border-slate-800 bg-[#0B1020] px-4 py-2">
          <span className="font-mono text-xs text-slate-300">
            Proposed Source{filePath ? ` — ${filePath}` : ''}
          </span>
          <span className="text-[11px] font-medium text-violet-300">AI Proposal (Unverified)</span>
        </div>
        <div className="overflow-x-auto p-3 font-mono text-xs leading-6">
          {proposedLines.map((line) => (
            <div key={`prop-${line.lineNum}`} className="flex gap-3 rounded px-2 hover:bg-emerald-500/10">
              <span className="w-7 shrink-0 select-none text-right text-slate-500">
                {line.lineNum}
              </span>
              <pre className="whitespace-pre text-slate-200">{line.text}</pre>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
