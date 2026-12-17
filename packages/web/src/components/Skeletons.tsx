import React from "react";
import { TriadLogoMark } from "./BrandIcons";

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = "h-4 w-full" }) => (
  <div aria-hidden="true" className={`rounded-lg skeleton-shimmer ${className}`} />
);

export const TriadLogoLoader: React.FC<{
  label?: string;
  size?: 96 | 40 | 24;
}> = ({ label = "Syncing Stellar Testnet", size = 40 }) => {
  const dim = size === 96 ? "h-24 w-24" : size === 40 ? "h-10 w-10" : "h-6 w-6";
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center gap-3 text-center ${
        size === 96 ? "py-14" : size === 40 ? "py-6" : "py-2"
      }`}
    >
      <TriadLogoMark variant="loader" className={dim} />
      {label && <div className="text-xs text-[#8EA2AA]">{label}</div>}
    </div>
  );
};

export const OracleCardSkeleton: React.FC = () => (
  <div className="rounded-[14px] border border-[#22323A] bg-[#121D22] p-5 space-y-4" aria-hidden="true">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#22323A] pb-4">
      <div className="flex items-center gap-3">
        <SkeletonBlock className="h-9 w-9 rounded-full" />
        <div className="space-y-2">
          <SkeletonBlock className="h-5 w-44" />
          <SkeletonBlock className="h-3.5 w-32" />
        </div>
      </div>
      <SkeletonBlock className="h-8 w-28" />
    </div>
    <div className="grid gap-3 md:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="min-h-[72px] rounded-[10px] border border-[#22323A] bg-[#0C1418] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <SkeletonBlock className="h-4 w-24" />
            <SkeletonBlock className="h-5 w-16 rounded-md" />
          </div>
          <SkeletonBlock className="h-6 w-28" />
          <SkeletonBlock className="h-2 w-full rounded-full" />
          <SkeletonBlock className="h-3.5 w-36" />
        </div>
      ))}
    </div>
  </div>
);

export const MarketViewSkeleton: React.FC = () => (
  <div className="space-y-4" aria-busy="true" aria-label="Loading market data">
    <div className="border-b border-[#22323A] pb-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <SkeletonBlock className="h-8 w-28 rounded-lg" />
          <SkeletonBlock className="h-8 w-44 rounded-lg" />
        </div>
        <SkeletonBlock className="h-4 w-40" />
      </div>
      <div className="flex gap-2 overflow-hidden">
        {[0, 1, 2].map((i) => (
          <SkeletonBlock key={i} className="h-14 w-56 shrink-0 rounded-xl" />
        ))}
      </div>
    </div>

    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <SkeletonBlock className="h-10 w-10 rounded-full" />
            <SkeletonBlock className="h-7 w-72" />
          </div>
          <SkeletonBlock className="h-12 w-28 rounded-xl" />
        </div>
        <div className="grid grid-cols-1 gap-3 border-y border-[#22323A] py-3 sm:grid-cols-3">
          <div className="min-h-[56px] space-y-2">
            <SkeletonBlock className="h-3.5 w-20" />
            <SkeletonBlock className="h-6 w-28" />
          </div>
          <div className="min-h-[56px] space-y-2">
            <SkeletonBlock className="h-3.5 w-20" />
            <SkeletonBlock className="h-6 w-28" />
          </div>
          <div className="min-h-[56px] space-y-2">
            <SkeletonBlock className="h-3.5 w-20" />
            <SkeletonBlock className="h-6 w-28" />
          </div>
        </div>
        <div className="rounded-[14px] border border-[#22323A] bg-[#121D22] p-5 space-y-3">
          <div className="flex justify-between">
            <SkeletonBlock className="h-5 w-48" />
            <SkeletonBlock className="h-7 w-32 rounded-lg" />
          </div>
          <SkeletonBlock className="h-[260px] w-full rounded-xl" />
        </div>
      </div>

      <div className="rounded-[14px] border border-[#22323A] bg-[#121D22] p-4 space-y-3">
        <SkeletonBlock className="h-10 w-full rounded-xl" />
        <SkeletonBlock className="h-9 w-full rounded-xl" />
        <SkeletonBlock className="h-24 w-full rounded-xl" />
        <SkeletonBlock className="h-11 w-full rounded-xl" />
      </div>
    </div>
  </div>
);
