"use client";

import { useMemo, useState } from "react";
import {
  Clock,
  Flame,
  Gamepad2,
  Hand,
  Heart,
  Search,
  Smile,
  SmilePlus,
  X,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  getEmojisByCategory,
  searchRoomEmojis,
  type EmojiCategoryId,
  type EmojiEntry,
} from "@/lib/constants/room-emojis";
import { cn } from "@/lib/utils/cn";

const RECENT_STORAGE_KEY = "duoverse:room-recent-emojis";
const MAX_RECENT = 14;

const CATEGORY_TABS: ReadonlyArray<{
  id: EmojiCategoryId;
  label: string;
  Icon: typeof Flame;
}> = [
  { id: "recent", label: "Recent", Icon: Clock },
  { id: "quick", label: "Quick", Icon: Flame },
  { id: "faces", label: "Faces", Icon: Smile },
  { id: "gaming", label: "Gaming", Icon: Gamepad2 },
  { id: "hands", label: "Hands", Icon: Hand },
  { id: "hearts", label: "Hearts", Icon: Heart },
];

function readRecentEmojis(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string").slice(0, MAX_RECENT)
      : [];
  } catch {
    return [];
  }
}

function saveRecentEmoji(char: string, prev: string[]): string[] {
  const next = [char, ...prev.filter((item) => item !== char)].slice(0, MAX_RECENT);
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in restricted/incognito contexts.
  }
  return next;
}

interface EmojiPickerPopoverProps {
  onSelect: (emoji: string) => void;
  disabled?: boolean;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
  inModal?: boolean;
  className?: string;
}

export function EmojiPickerPopover({
  onSelect,
  disabled = false,
  align = "start",
  side = "top",
  inModal = false,
  className,
}: EmojiPickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>(() => readRecentEmojis());
  const [category, setCategory] = useState<EmojiCategoryId>(() =>
    readRecentEmojis().length > 0 ? "recent" : "quick",
  );

  const visibleEntries = useMemo<readonly EmojiEntry[]>(() => {
    if (query.trim().length > 0) {
      return searchRoomEmojis(query);
    }
    if (category === "recent") {
      return recent.map((char) => ({
        char,
        label: `Recent emoji ${char}`,
        keywords: [],
        category: "gaming",
      }));
    }
    return getEmojisByCategory(category);
  }, [category, query, recent]);

  const handlePick = (char: string) => {
    setRecent((prev) => saveRecentEmoji(char, prev));
    onSelect(char);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label="Insert emoji"
          className={cn(
            "inline-grid size-9 shrink-0 place-items-center rounded-[var(--radius-sm)] text-text-secondary transition-[background-color,color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:bg-bg-overlay hover:text-primary active:scale-[0.94] disabled:pointer-events-none disabled:opacity-45",
            open && "bg-bg-overlay text-primary",
            className,
          )}
        >
          <SmilePlus className="size-[18px]" aria-hidden="true" />
        </button>
      </PopoverTrigger>

      <PopoverContent
        align={align}
        side={side}
        sideOffset={10}
        usePortal={!inModal}
        className="w-[min(324px,calc(100vw-24px))] overflow-hidden p-0"
      >
        <div className="flex flex-col">
          {/* Search bar */}
          <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-2.5">
            <Search className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search emojis (gg, win, fire)…"
              aria-label="Search emojis"
              className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted focus:outline-none"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear emoji search"
                onClick={() => setQuery("")}
                className="grid size-6 shrink-0 place-items-center rounded-full text-text-muted hover:bg-bg-raised hover:text-text-primary"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Category rail */}
          {!query.trim() && (
            <div
              role="tablist"
              aria-label="Emoji categories"
              className="flex items-center gap-1 border-b border-border-subtle px-2 py-1.5"
            >
              {CATEGORY_TABS.map(({ id, label, Icon }) => {
                const active = category === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={label}
                    title={label}
                    onClick={() => setCategory(id)}
                    className={cn(
                      "grid size-8 flex-1 place-items-center rounded-[var(--radius-sm)] transition-colors duration-[var(--dur-fast)]",
                      active
                        ? "bg-bg-raised text-primary"
                        : "text-text-muted hover:bg-bg-raised/60 hover:text-text-primary",
                    )}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          )}

          {/* Emoji grid */}
          <div className="max-h-[224px] min-h-[140px] overflow-y-auto p-2">
            {visibleEntries.length === 0 ? (
              <div className="flex h-[124px] flex-col items-center justify-center gap-1 px-4 text-center">
                <p className="text-xs font-medium text-text-secondary">
                  {category === "recent" && !query.trim()
                    ? "No recent emojis yet."
                    : "No matching emojis."}
                </p>
                {category === "recent" && !query.trim() && (
                  <button
                    type="button"
                    onClick={() => setCategory("quick")}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    Browse quick reactions
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-7 gap-1">
                {visibleEntries.map((entry, idx) => (
                  <button
                    key={`${entry.char}-${idx}`}
                    type="button"
                    aria-label={entry.label}
                    title={entry.label}
                    onClick={() => handlePick(entry.char)}
                    className="grid size-9 place-items-center rounded-[var(--radius-sm)] text-[20px] leading-none transition-[background-color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:scale-110 hover:bg-bg-raised active:scale-95"
                  >
                    {entry.char}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
