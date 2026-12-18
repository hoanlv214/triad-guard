import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Globe, Search } from "lucide-react";
import {
  formatHhMmSsWithZone,
  getLocalUtcOffsetLabel,
  getTimeZoneLabel,
  getTimeZoneOption,
  TIMEZONE_OPTIONS,
  type TimeZoneMode,
} from "../lib/timeFormat";

interface Props {
  value: TimeZoneMode;
  onChange: (next: TimeZoneMode) => void;
  nowSec: number;
}

export const TimezoneSelector: React.FC<Props> = ({ value, onChange, nowSec }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      const id = setTimeout(() => searchRef.current?.focus(), 0);
      return () => clearTimeout(id);
    }
    setQuery("");
  }, [open]);

  const localOffsetLabel = useMemo(() => getLocalUtcOffsetLabel(nowSec), [nowSec]);
  const activeOption = getTimeZoneOption(value);
  const activeTitle =
    value === "utc"
      ? "UTC (Coordinated Universal Time)"
      : value === "local"
        ? `Local (${localOffsetLabel})`
        : activeOption
          ? activeOption.label
          : getTimeZoneLabel(value, nowSec);

  const normQuery = query.trim().toLowerCase();

  const showUtc =
    !normQuery ||
    "utc".includes(normQuery) ||
    "coordinated universal time".includes(normQuery);
  const showLocal =
    !normQuery ||
    "local".includes(normQuery) ||
    "browser".includes(normQuery) ||
    localOffsetLabel.toLowerCase().includes(normQuery);

  const filteredPresets = useMemo(() => {
    if (!normQuery) return TIMEZONE_OPTIONS;
    return TIMEZONE_OPTIONS.filter(
      (opt) =>
        opt.label.toLowerCase().includes(normQuery) ||
        opt.city.toLowerCase().includes(normQuery) ||
        opt.id.toLowerCase().includes(normQuery) ||
        (opt.keywords?.toLowerCase().includes(normQuery) ?? false),
    );
  }, [normQuery]);

  const handleSelect = (next: TimeZoneMode) => {
    onChange(next);
    setQuery("");
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Select timezone"
        title={`Timezone: ${activeTitle}`}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 font-mono text-[11px] font-semibold transition ${
          open
            ? "border-[#00BEF0]/60 bg-[#17242A] text-white"
            : "border-white/[0.08] bg-[#0F141C] text-[#CBD5E1] hover:border-white/20 hover:text-white"
        }`}
      >
        <Globe className="h-3 w-3 shrink-0 text-[#00BEF0]" />
        <span className="hidden sm:inline tabular-nums">
          {formatHhMmSsWithZone(nowSec, value)}
        </span>
        <span className="sm:hidden tabular-nums">
          {getTimeZoneLabel(value, nowSec)}
        </span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 text-[#8EA2AA] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1.5 w-64 overflow-hidden rounded-xl border border-white/[0.12] bg-[#111920] shadow-2xl">
          <div className="border-b border-white/[0.08] p-2">
            <div className="flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0E14] px-2.5 focus-within:border-[#00BEF0]/50">
              <Search className="h-3.5 w-3.5 shrink-0 text-[#64707D]" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search timezone or city..."
                aria-label="Search timezone or city"
                className="w-full bg-transparent text-xs text-white outline-none placeholder:text-[#64707D]"
              />
            </div>
          </div>

          <div role="listbox" aria-label="Timezones" className="max-h-72 overflow-y-auto py-1">
            {showUtc && (
              <button
                type="button"
                role="option"
                aria-selected={value === "utc"}
                onClick={() => handleSelect("utc")}
                className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                  value === "utc"
                    ? "bg-[#1B2432] font-semibold text-[#ACF47D]"
                    : "text-[#CBD5E1] hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <div className="min-w-0">
                  <div>UTC</div>
                  <div className="text-[10px] text-[#64707D]">Coordinated Universal Time</div>
                </div>
                {value === "utc" && <Check className="h-3.5 w-3.5 shrink-0 text-[#ACF47D]" />}
              </button>
            )}

            {showLocal && (
              <button
                type="button"
                role="option"
                aria-selected={value === "local"}
                onClick={() => handleSelect("local")}
                className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                  value === "local"
                    ? "bg-[#1B2432] font-semibold text-[#ACF47D]"
                    : "text-[#CBD5E1] hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <div className="min-w-0">
                  <div>Local ({localOffsetLabel})</div>
                  <div className="text-[10px] text-[#64707D]">Browser timezone</div>
                </div>
                {value === "local" && <Check className="h-3.5 w-3.5 shrink-0 text-[#ACF47D]" />}
              </button>
            )}

            {(showUtc || showLocal) && filteredPresets.length > 0 && (
              <div className="my-1 border-t border-white/[0.07]" />
            )}

            {filteredPresets.map((opt) => {
              const selected = value === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => handleSelect(opt.id)}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                    selected
                      ? "bg-[#1B2432] font-semibold text-[#ACF47D]"
                      : "text-[#CBD5E1] hover:bg-white/[0.06] hover:text-white"
                  }`}
                >
                  <span className="truncate font-mono text-[11px]">{opt.label}</span>
                  {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[#ACF47D]" />}
                </button>
              );
            })}

            {!showUtc && !showLocal && filteredPresets.length === 0 && (
              <div className="px-3 py-4 text-center text-xs text-[#64707D]">
                No matching timezone
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
