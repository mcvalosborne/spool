"use client";

import Image from "next/image";
import { useState } from "react";

export interface LandingTab {
  label: string;
  src: string;
  width: number;
  height: number;
  alt: string;
  caption?: string;
}

/** A picture with a row of tabs that swaps it. Used for backgrounds and canvas shapes. */
export function LandingTabs({
  tabs,
  frameClass = "",
}: {
  tabs: LandingTab[];
  frameClass?: string;
}) {
  const [active, setActive] = useState(0);
  const tab = tabs[active];
  return (
    <div className="lt">
      <div className={`lt-frame ${frameClass}`}>
        {tabs.map((t, i) => (
          <Image
            key={t.src}
            src={t.src}
            alt={t.alt}
            width={t.width}
            height={t.height}
            sizes="(max-width: 1100px) 100vw, 1040px"
            className={i === active ? "lt-img on" : "lt-img"}
            aria-hidden={i !== active}
          />
        ))}
      </div>
      <div className="lt-tabs" role="tablist">
        {tabs.map((t, i) => (
          <button
            key={t.label}
            type="button"
            role="tab"
            aria-selected={i === active}
            className={i === active ? "lt-tab on" : "lt-tab"}
            onClick={() => setActive(i)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab?.caption ? <p className="lt-caption">{tab.caption}</p> : null}
    </div>
  );
}
