'use client';

import * as React from 'react';
import { Search } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { contains } from '@/lib/utils';

export interface CheckListItem {
  id: number;
  label: string;
  sub?: string;
}

/** Searchable multi-select, used for both directions of the user ↔ source mapping. */
export function CheckList({
  items,
  selected,
  onChange,
  noun,
  loading,
}: {
  items: CheckListItem[];
  selected: number[];
  onChange: (ids: number[]) => void;
  /** Plural, e.g. "sources". */
  noun: string;
  loading?: boolean;
}) {
  const [search, setSearch] = React.useState('');
  const chosen = new Set(selected);
  const visible = items.filter(
    (item) => contains(item.label, search) || contains(item.sub, search),
  );

  function toggle(id: number, on: boolean) {
    onChange(on ? [...selected, id] : selected.filter((value) => value !== id));
  }

  return (
    <div className="space-y-2">
      <Input
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={`Search ${noun}…`}
        aria-label={`Search ${noun}`}
        icon={<Search />}
        // Enter in a search box must not submit the surrounding form.
        onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
      />

      <ul className="max-h-48 overflow-y-auto rounded-lg border border-border p-1">
        {visible.length === 0 ? (
          <li className="px-3 py-4 text-center text-sm text-muted-foreground">
            {loading ? `Loading ${noun}…` : `No ${noun} found.`}
          </li>
        ) : (
          visible.map((item) => (
            <li key={item.id}>
              <label className="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 hover:bg-accent/60">
                <Checkbox
                  checked={chosen.has(item.id)}
                  onCheckedChange={(checked) => toggle(item.id, checked === true)}
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{item.label}</span>
                  {item.sub ? (
                    <span className="block truncate text-xs text-muted-foreground">{item.sub}</span>
                  ) : null}
                </span>
              </label>
            </li>
          ))
        )}
      </ul>

      <p className="text-xs text-muted-foreground">
        {selected.length} {noun} selected
      </p>
    </div>
  );
}
