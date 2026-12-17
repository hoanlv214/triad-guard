import React from "react";

export type TriadLogoVariant = "static" | "intro" | "loader";

interface TriadLogoProps {
  className?: string;
  variant?: TriadLogoVariant;
  animated?: boolean;
}

export const TriadLogoMark: React.FC<TriadLogoProps> = ({
  className = "h-7 w-7",
  variant,
  animated = false,
}) => {
  const resolvedVariant: TriadLogoVariant = variant ?? (animated ? "loader" : "static");
  const modeClass =
    resolvedVariant === "intro"
      ? "tg-intro"
      : resolvedVariant === "loader"
        ? "tg-loader"
        : "";

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`tg-mark ${modeClass} shrink-0 ${className}`}
      aria-hidden="true"
    >
      <path
        className="tg-shield"
        pathLength={1}
        d="M32 4 56 13V30C56 45 46 55 32 61 18 55 8 45 8 30V13Z"
      />
      <path className="tg-edge tg-e1" pathLength={1} d="M32 19 20 39" />
      <path className="tg-edge tg-e2" pathLength={1} d="M20 39H44" />
      <path className="tg-edge tg-e3" pathLength={1} d="M44 39 32 19" />
      <circle className="tg-node tg-n1" cx="32" cy="19" r="5" />
      <circle className="tg-node tg-n2" cx="20" cy="39" r="5" />
      <circle className="tg-node tg-node-c tg-n3" cx="44" cy="39" r="5" />
      <circle className="tg-core" cx="32" cy="32" r="3" />
    </svg>
  );
};

export const BtcIcon: React.FC<{ className?: string }> = ({ className = "h-10 w-10" }) => (
  <img
    src="/tokens/btc.svg"
    alt=""
    loading="eager"
    decoding="async"
    draggable={false}
    className={`rounded-full object-contain shrink-0 ${className}`}
  />
);

export const EthIcon: React.FC<{ className?: string }> = ({ className = "h-10 w-10" }) => (
  <img
    src="/tokens/eth.svg"
    alt=""
    loading="eager"
    decoding="async"
    draggable={false}
    className={`rounded-full object-contain shrink-0 ${className}`}
  />
);

export const SolIcon: React.FC<{ className?: string }> = ({ className = "h-10 w-10" }) => (
  <img
    src="/tokens/sol.svg"
    alt=""
    loading="eager"
    decoding="async"
    draggable={false}
    className={`rounded-full object-contain shrink-0 ${className}`}
  />
);

export const XlmIcon: React.FC<{ className?: string }> = ({ className = "h-5 w-5" }) => (
  <img
    src="/tokens/xlm.svg"
    alt=""
    loading="eager"
    decoding="async"
    draggable={false}
    className={`rounded-full object-contain shrink-0 ${className}`}
  />
);

export const AssetIcon: React.FC<{ asset: string; className?: string }> = ({
  asset,
  className = "h-10 w-10",
}) => {
  const upper = asset.toUpperCase();
  if (upper === "BTC") return <BtcIcon className={className} />;
  if (upper === "ETH") return <EthIcon className={className} />;
  if (upper === "SOL") return <SolIcon className={className} />;
  return <XlmIcon className={className} />;
};
