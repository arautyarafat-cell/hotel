import React from 'react';

export const PedrasNegrasLogo: React.FC<{ className?: string }> = ({ className = '' }) => {
  return (
    <div className={`flex flex-col items-center select-none ${className}`}>
      <svg
        viewBox="0 0 220 112"
        className="w-[156px] h-[79px]"
        aria-label="Logótipo Hotel Pedras Negras"
      >
        <defs>
          <linearGradient id="pn-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8baac7" />
            <stop offset="55%" stopColor="#d8e1e8" />
            <stop offset="100%" stopColor="#e9dec4" />
          </linearGradient>
          <clipPath id="pn-arch">
            <path d="M 60 58 L 60 33 A 50 30 0 0 1 160 33 L 160 58 Z" />
          </clipPath>
        </defs>

        {/* Arched landscape crest of Pedras Negras */}
        <g clipPath="url(#pn-arch)">
          <rect x="58" y="2" width="104" height="58" fill="url(#pn-sky)" />
          {/* Soft sun glow */}
          <circle cx="110" cy="24" r="14" fill="#f7eed3" opacity="0.7" />
          {/* Distant monoliths */}
          <path
            d="M 62 56 L 66 31 Q 72 20 79 29 L 83 56 Z"
            fill="#6c665d"
          />
          <path
            d="M 79 56 L 84 22 Q 92 10 101 21 L 106 56 Z"
            fill="#565149"
          />
          <path
            d="M 101 56 L 108 16 Q 116 6 125 18 L 131 56 Z"
            fill="#47423c"
          />
          <path
            d="M 127 56 L 133 25 Q 141 15 148 26 L 156 56 Z"
            fill="#615b52"
          />
          {/* Highlights on rock formations */}
          <path d="M 92 17 Q 97 22 96 42" stroke="#8f8574" strokeWidth="2" fill="none" opacity="0.65" />
          <path d="M 116 12 Q 121 20 120 44" stroke="#7d7465" strokeWidth="2" fill="none" opacity="0.6" />
          {/* Greenery at base */}
          <path
            d="M 58 50 Q 75 43 92 49 Q 110 44 128 49 Q 145 43 162 49 L 162 60 L 58 60 Z"
            fill="#4d5d3b"
          />
          <path
            d="M 58 53 Q 84 48 110 52 Q 138 47 162 53 L 162 60 L 58 60 Z"
            fill="#3b492c"
          />
        </g>

        {/* Subtle arch outline */}
        <path
          d="M 60 58 L 60 33 A 50 30 0 0 1 160 33 L 160 58"
          fill="none"
          stroke="#4b4f56"
          strokeWidth="1.2"
        />

        {/* Horizontal rules + HOTEL */}
        <line x1="56" y1="67" x2="90" y2="67" stroke="#4b4f56" strokeWidth="1" />
        <text
          x="110"
          y="70"
          textAnchor="middle"
          fontSize="8.5"
          fontFamily="Georgia, 'Times New Roman', serif"
          letterSpacing="2"
          fill="#2d3136"
          fontWeight="600"
        >
          HOTEL
        </text>
        <line x1="130" y1="67" x2="164" y2="67" stroke="#4b4f56" strokeWidth="1" />

        {/* PEDRAS NEGRAS title */}
        <text
          x="110"
          y="89"
          textAnchor="middle"
          fontSize="18"
          fontFamily="Georgia, 'Times New Roman', serif"
          letterSpacing="1.6"
          fill="#1f2328"
          fontWeight="700"
        >
          PEDRAS NEGRAS
        </text>

        {/* Decorative stars */}
        <text
          x="110"
          y="102"
          textAnchor="middle"
          fontSize="9"
          letterSpacing="3"
          fill="#7a7e85"
        >
          ★ ★ ★
        </text>
      </svg>
    </div>
  );
};
