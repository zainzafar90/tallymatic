import { Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './button';

interface EditableLinesProps<T extends { key: string }> {
  lines: T[];
  onChange: (lines: T[]) => void;
  newLine: () => T;
  addLabel: string;
  removeLabel: (number: number) => string;
  canAdd?: boolean;
  children: (line: T, number: number, change: (patch: Partial<T>) => void) => ReactNode;
}

export function EditableLines<T extends { key: string }>({
  lines, onChange, newLine, addLabel, removeLabel, canAdd = true, children,
}: EditableLinesProps<T>) {
  return (
    <div className="space-y-3">
      {lines.map((line, index) => (
        <div key={line.key} className="flex items-end gap-2 rounded-xl border border-zinc-950/10 p-3 dark:border-white/10">
          <div className="min-w-0 flex-1">
            {children(line, index + 1, patch => onChange(lines.map(row => row.key === line.key ? { ...row, ...patch } : row)))}
          </div>
          {lines.length > 1 && (
            <Button
              size="sm" variant="ghost" aria-label={removeLabel(index + 1)}
              onClick={() => onChange(lines.filter(row => row.key !== line.key))}
            >
              <Trash2 className="size-4" />
            </Button>
          )}
        </div>
      ))}
      <Button size="sm" disabled={!canAdd} onClick={() => onChange([...lines, newLine()])}>
        <Plus className="size-4" /> {addLabel}
      </Button>
    </div>
  );
}
