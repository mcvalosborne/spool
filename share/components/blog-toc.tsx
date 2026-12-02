"use client";

import { useEffect, useRef, useState } from "react";
import type { Heading } from "@/lib/blog";

/**
 * "On this page" menu for a blog post. On wide screens it sits beside the article and stays
 * in view while you scroll, highlighting the section you're reading. On narrow screens it
 * folds into a "Contents" box above the article.
 */
export function BlogToc({
  toc,
  inline = false,
}: {
  toc: Heading[];
  inline?: boolean;
}) {
  const [active, setActive] = useState<string | null>(toc[0]?.id ?? null);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (inline) return;
    const els = toc
      .map((h) => document.getElementById(h.id))
      .filter((e): e is HTMLElement => !!e);
    if (els.length === 0) return;
    const update = () => {
      // The current section is the last heading that has scrolled past the top band.
      const line = 120;
      let current = els[0]!.id;
      for (const el of els) {
        if (el.getBoundingClientRect().top - line <= 0) current = el.id;
        else break;
      }
      // At the very bottom, the last section wins even if its heading never reached the band.
      if (
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 4
      ) {
        current = els[els.length - 1]!.id;
      }
      setActive(current);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [toc, inline]);

  // Keep the highlighted link visible inside the menu when the menu itself scrolls.
  useEffect(() => {
    const list = listRef.current;
    const link = list?.querySelector<HTMLElement>(`a[data-id="${active}"]`);
    if (!list || !link) return;
    const top = link.offsetTop;
    if (
      top < list.scrollTop ||
      top + link.offsetHeight > list.scrollTop + list.clientHeight
    ) {
      list.scrollTo({ top: top - list.clientHeight / 3, behavior: "smooth" });
    }
  }, [active]);

  if (toc.length < 3) return null;

  const links = (ref?: React.Ref<HTMLOListElement>) => (
    <ol ref={ref}>
      {toc.map((h) => (
        <li key={h.id} className={h.depth === 3 ? "toc-sub" : undefined}>
          <a
            href={`#${h.id}`}
            data-id={h.id}
            aria-current={active === h.id ? "location" : undefined}
            onClick={(e) => {
              const details = (e.currentTarget as HTMLElement).closest(
                "details",
              );
              if (details) details.open = false;
            }}
          >
            {h.text}
          </a>
        </li>
      ))}
    </ol>
  );

  if (inline) {
    return (
      <details className="blog-toc-mobile">
        <summary>Contents</summary>
        <nav aria-label="Contents">{links()}</nav>
      </details>
    );
  }

  return (
    <nav className="blog-toc" aria-label="On this page">
      <p className="blog-toc-title">On this page</p>
      {links(listRef)}
      <a className="blog-toc-top" href="#top">
        Back to top ↑
      </a>
    </nav>
  );
}
