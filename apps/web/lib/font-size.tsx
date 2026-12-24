"use client";

import { useState, type ReactNode } from "react";

/** Font-size control in the top bar. Changes the root size only; no data is stored. */
const SIZES: { label: string; px: number }[] = [
  { label: "A--", px: 13 },
  { label: "A-", px: 15 },
  { label: "A", px: 16 },
  { label: "A+", px: 18 },
  { label: "A++", px: 20 },
];

export function FontSizeControl(): ReactNode {
  const [active, setActive] = useState(2);

  function choose(index: number): void {
    const size = SIZES[index];
    if (size === undefined) return;
    setActive(index);
    document.documentElement.style.fontSize = `${String(size.px)}px`;
  }

  return (
    <div className="font-size" role="group" aria-label="Text size">
      {SIZES.map((size, index) => (
        <button
          key={size.label}
          type="button"
          className="font-size-button"
          aria-pressed={index === active}
          onClick={() => {
            choose(index);
          }}
        >
          {size.label}
        </button>
      ))}
    </div>
  );
}
