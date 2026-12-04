import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { languageNativeName, savedLanguage } from "@/lib/locale-preferences";
import { loadDictionary } from "./dictionary";
import { catalogVersion, getDictionaryVersion, getLanguage, getStoredLanguage, hasDictionary, mergeEntries, setActiveDictionary, storeLanguage } from "./runtime";

const LS_AUTO = "yaj:auto-translate";

type I18nValue = {
  /** The language the interface is shown in. */
  language: string;
  /** Switch language now; saved to the account when signed in, otherwise to this device. */
  setLanguage: (code: string) => Promise<void>;
  /** Whether public posts and listings are translated automatically for this viewer. */
  autoTranslate: boolean;
  setAutoTranslate: (on: boolean) => void;
};

const I18nContext = createContext<I18nValue>({
  language: "en",
  setLanguage: async () => {},
  autoTranslate: true,
  setAutoTranslate: () => {},
});

export const useI18n = () => useContext(I18nContext);

export function I18nProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const [device, setDevice] = useState(getStoredLanguage);
  const [epoch, setEpoch] = useState(0);
  const [busy, setBusy] = useState<{ lang: string; percent: number | null } | null>(null);
  const [autoTranslate, setAuto] = useState(() => {
    try { return localStorage.getItem(LS_AUTO) !== "off"; } catch { return true; }
  });
  const attempted = useRef("");
  const signedIn = !!user;
  const desired = (user && savedLanguage(user.user_metadata)) || device;

  useEffect(() => {
    if (loading) return;
    const current = getLanguage() === desired && (desired === "en" || hasDictionary());
    const fresh = desired === "en" || getDictionaryVersion() === catalogVersion();
    if (current && fresh) return;
    const attempt = `${desired}:${signedIn}`;
    if (attempted.current === attempt) return;
    attempted.current = attempt;

    if (desired === "en") {
      setActiveDictionary("en", null);
      setEpoch((n) => n + 1);
      return;
    }
    let cancelled = false;
    if (!current) setBusy({ lang: desired, percent: null });
    void loadDictionary(
      desired,
      signedIn,
      (part, done, total) => {
        if (cancelled) return;
        mergeEntries(desired, part);
        if (total > 1) setBusy({ lang: desired, percent: Math.round((done / total) * 100) });
      },
      () => cancelled,
    ).then((load) => {
      if (cancelled) return;
      if (!current) {
        setActiveDictionary(desired, load.entries, load.remaining ? "" : load.version);
        setEpoch((n) => n + 1);
      } else {
        mergeEntries(desired, load.entries, load.remaining ? undefined : load.version);
      }
      setBusy(null);
      void load.remaining?.then((complete) => {
        if (cancelled) return;
        if (complete) mergeEntries(desired, {}, catalogVersion());
        setBusy(null);
      });
    });
    return () => {
      cancelled = true;
      setBusy(null);
    };
  }, [desired, signedIn, loading]);

  const setLanguage = useCallback(async (code: string) => {
    if (user) {
      const { error } = await supabase.auth.updateUser({ data: { preferred_language: code } });
      if (error) throw error;
    }
    storeLanguage(code);
    setDevice(code);
  }, [user]);

  const setAutoTranslate = useCallback((on: boolean) => {
    setAuto(on);
    try { localStorage.setItem(LS_AUTO, on ? "on" : "off"); } catch { /* storage unavailable */ }
  }, []);

  const value = useMemo(
    () => ({ language: desired, setLanguage, autoTranslate, setAutoTranslate }),
    [desired, setLanguage, autoTranslate, setAutoTranslate],
  );

  return (
    <I18nContext.Provider value={value}>
      {/* Remounting on a language change redraws every screen in the new language at once. */}
      <Fragment key={epoch}>{children}</Fragment>
      {busy && (
        <div
          role="status"
          className="pointer-events-none fixed left-1/2 top-[max(0.75rem,env(safe-area-inset-top))] z-[300] flex -translate-x-1/2 items-center gap-2 rounded-full bg-foreground px-4 py-2 text-xs font-semibold text-background shadow-lg"
        >
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-background border-t-transparent" />
          <span>{languageNativeName(busy.lang)}{busy.percent != null ? ` ${busy.percent}%` : "…"}</span>
        </div>
      )}
    </I18nContext.Provider>
  );
}
