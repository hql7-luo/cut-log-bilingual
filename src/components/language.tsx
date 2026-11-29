"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { asLanguage, translate, type Language, type Translate } from "../lib/locale";
import { DEMO_EDITION } from "../lib/public-config";

const storageKey = "cut-log:language";
const initialLanguage = DEMO_EDITION ? "en" : "zh";
const LanguageContext = createContext<{ language: Language; t: Translate; setLanguage: (language: Language) => void }>({
  language: initialLanguage, t: (message, ...values) => translate(initialLanguage, message, ...values), setLanguage: () => {},
});

// Self-hosted accounts can remember a language across visits.
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, update] = useState<Language>(initialLanguage);
  useEffect(() => {
    if (DEMO_EDITION) return;
    function read() {
      const openLanguage = asLanguage(new URLSearchParams(window.location.search).get("lang"));
      if (openLanguage) { update(openLanguage); return; }
      try { update(asLanguage(localStorage.getItem(storageKey)) ?? "zh"); }
      catch { update("zh"); }
    }
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  useEffect(() => {
    document.documentElement.lang = language === "en" ? "en" : "zh-CN";
    const title = "DayBaseline";
    document.title = title;
    document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute("content", title);
    document.querySelector('link[rel="manifest"]')?.setAttribute("href", language === "en" ? "/manifest.en.webmanifest" : "/manifest.webmanifest");
  }, [language]);

  const value = useMemo(() => ({
    language,
    t: (message: string | TemplateStringsArray, ...values: unknown[]) => translate(language, message, ...values),
    setLanguage(next: Language) {
      if (DEMO_EDITION) return;
      update(next);
      try { localStorage.setItem(storageKey, next); } catch { /* The switch still works in this tab. */ }
      const url = new URL(window.location.href);
      if (url.protocol !== "file:") {
        url.searchParams.set("lang", next);
        window.history.replaceState(window.history.state, "", url);
      }
    },
  }), [language]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}
