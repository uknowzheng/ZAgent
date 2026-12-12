"use client";

import * as React from "react";
import { Check, ChevronDown, Plus } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "cmdk";

import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface ComboboxOption {
  value: string;
  label?: string;
  description?: string;
  keywords?: string[];
}

const EMPTY_SENTINEL = "__combobox_empty__";

interface ComboboxProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<string | ComboboxOption>;
  placeholder?: string;
  searchPlaceholder?: string;
  /** 允许输入选项之外的自定义值（模型 ID 等自由文本）。 */
  allowCustom?: boolean;
  /** 提供时在列表首行出现「清空 → 空值」选项。 */
  emptyValueLabel?: string;
  emptyValueDescription?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}

function normalize(options: Array<string | ComboboxOption>): ComboboxOption[] {
  return options.map((option) =>
    typeof option === "string" ? { value: option } : option,
  );
}

/**
 * Combobox：触发器外观与 Input / Select 对齐，面板为 Radix Popover + cmdk Command。
 * 用于「选推荐值或输入自定义值」的字段，例如 Agent 模型选择。
 */
export function Combobox({
  id,
  value,
  onChange,
  options,
  placeholder = "请选择…",
  searchPlaceholder = "搜索或输入…",
  allowCustom = false,
  emptyValueLabel,
  emptyValueDescription,
  disabled = false,
  className,
  "aria-label": ariaLabel,
}: ComboboxProps) {
  const normalized = React.useMemo(() => normalize(options), [options]);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState(value);

  React.useEffect(() => {
    // 打开时从空查询展示全部选项；触发器上已有当前值，无需在搜索框里重复。
    if (open) setQuery("");
  }, [open]);

  const selected = normalized.find((option) => option.value === value);
  const displayText = value ? (selected?.label ?? value) : placeholder;
  const trimmedQuery = query.trim();
  const showCustomItem =
    allowCustom &&
    trimmedQuery.length > 0 &&
    trimmedQuery !== value &&
    !normalized.some((option) => option.value === trimmedQuery);

  function commit(next: string) {
    onChange(next);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            "flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-input bg-white px-3 py-1 text-left text-sm text-slate-700 shadow-xs outline-none transition",
            "hover:border-brand-200 focus-visible:border-brand-300 focus-visible:ring-2 focus-visible:ring-ring/50",
            "disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400",
            !value && "text-slate-400",
            className,
          )}
        >
          <span className="min-w-0 truncate">{displayText}</span>
          <ChevronDown className="size-4 shrink-0 text-slate-400" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
        <Command label={ariaLabel ?? "combobox"} className="flex flex-col overflow-hidden rounded-xl bg-popover text-slate-700">
          <CommandInput
            placeholder={searchPlaceholder}
            value={query}
            onValueChange={setQuery}
            className="h-11 w-full border-b border-slate-100 bg-transparent px-3 text-sm text-slate-700 outline-none placeholder:text-slate-400"
          />
          <CommandList className="max-h-64 overflow-y-auto p-1">
            <CommandEmpty className="px-3 py-4 text-center text-xs text-slate-400">
              未找到匹配项，可换个关键词再试
            </CommandEmpty>

            {showCustomItem && (
              <CommandItem
                value={trimmedQuery}
                onSelect={() => commit(trimmedQuery)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 outline-none aria-selected:bg-brand-50 aria-selected:text-brand-700"
              >
                <Plus className="size-4 shrink-0 text-brand-600" />
                <span className="min-w-0 truncate">
                  使用自定义：<span className="font-mono">{trimmedQuery}</span>
                </span>
              </CommandItem>
            )}

            {emptyValueLabel && (
              <CommandGroup>
                <CommandItem
                  value={EMPTY_SENTINEL}
                  keywords={["默认", "留空", "清空", emptyValueLabel]}
                  onSelect={() => commit("")}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 outline-none aria-selected:bg-brand-50 aria-selected:text-brand-700"
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    {value === "" && <Check className="size-4 text-brand-600" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{emptyValueLabel}</span>
                    {emptyValueDescription && (
                      <span className="block truncate text-[11px] text-slate-400">
                        {emptyValueDescription}
                      </span>
                    )}
                  </span>
                </CommandItem>
              </CommandGroup>
            )}

            <CommandGroup>
              {normalized.map((option) => {
                const isSelected = value === option.value;
                return (
                  <CommandItem
                    key={option.value}
                    value={option.value}
                    keywords={option.keywords}
                    onSelect={() => commit(option.value)}
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 outline-none aria-selected:bg-brand-50 aria-selected:text-brand-700"
                  >
                    <span className="flex size-4 shrink-0 items-center justify-center">
                      {isSelected && <Check className="size-4 text-brand-600" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-[13px]">
                        {option.label ?? option.value}
                      </span>
                      {option.description && (
                        <span className="block truncate text-[11px] text-slate-400">
                          {option.description}
                        </span>
                      )}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
          {allowCustom && (
            <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-400">
              输入完整模型 ID 后，按回车或点「使用自定义」确认
            </p>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export type { ComboboxProps };
