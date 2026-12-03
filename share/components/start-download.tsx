"use client";

import { useEffect } from "react";

/** Starts the download once the page has shown, so the browser stays on the thanks page. */
export function StartDownload() {
  useEffect(() => {
    const t = setTimeout(() => {
      // /download is a file (a redirect to the .dmg), not a page, so the router is the wrong tool.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/download";
    }, 400);
    return () => clearTimeout(t);
  }, []);
  return null;
}
