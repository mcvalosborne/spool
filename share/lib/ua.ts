export interface UaInfo {
  device: "Phone" | "Tablet" | "Desktop" | "Bot" | "Unknown";
  browser: string;
  os: string;
}

/** Coarse, dependency-free user-agent read. Good enough for "Safari on iPhone". */
export function parseUserAgent(ua: string | null | undefined): UaInfo {
  if (!ua) return { device: "Unknown", browser: "Unknown", os: "Unknown" };
  const s = ua.slice(0, 400);

  let os = "Unknown";
  if (/iPhone|iPod/.test(s)) os = "iOS";
  else if (/iPad/.test(s)) os = "iPadOS";
  else if (/Android/.test(s)) os = "Android";
  else if (/CrOS/.test(s)) os = "ChromeOS";
  else if (/Windows/.test(s)) os = "Windows";
  else if (/Mac OS X|Macintosh/.test(s)) os = "macOS";
  else if (/Linux|X11/.test(s)) os = "Linux";

  let browser = "Unknown";
  if (/Edg(e|A|iOS)?\//.test(s)) browser = "Edge";
  else if (/OPR\/|Opera/.test(s)) browser = "Opera";
  else if (/SamsungBrowser\//.test(s)) browser = "Samsung Internet";
  else if (/Firefox\/|FxiOS\//.test(s)) browser = "Firefox";
  else if (/Chrome\/|CriOS\//.test(s)) browser = "Chrome";
  else if (/Safari\//.test(s) && /Version\//.test(s)) browser = "Safari";
  else if (/AppleWebKit/.test(s) && /Mobile\//.test(s)) browser = "In-app browser";

  let device: UaInfo["device"] = "Desktop";
  if (/bot|crawler|spider|preview|facebookexternalhit|slackbot|curl|wget/i.test(s)) device = "Bot";
  else if (/iPad|Tablet/.test(s) || (/Android/.test(s) && !/Mobile/.test(s))) device = "Tablet";
  else if (/iPhone|iPod|Mobile|Android/.test(s)) device = "Phone";
  else if (os === "Unknown") device = "Unknown";

  return { device, browser, os };
}
