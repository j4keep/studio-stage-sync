import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n/I18nProvider";
import { likelySameLanguage, translateText, worthTranslating, type TranslationResult } from "@/i18n/translate-client";

type Props = {
  /** The author's original text. It is never changed or saved over. */
  text: string | null | undefined;
  className?: string;
  /** Hide the "Translated by YAJ" note where there is no room for it, such as small thumbnails. */
  note?: boolean;
};

/**
 * Shows public written content in the viewer's language, with a "Translated by YAJ" note and a
 * way back to the original. If translation is off, unneeded or unavailable, the original shows.
 */
export default function TranslatedText({ text, className, note = true }: Props) {
  const { user } = useAuth();
  const { language, autoTranslate } = useI18n();
  const ref = useRef<HTMLSpanElement>(null);
  const [result, setResult] = useState<TranslationResult | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const eligible = !!user && autoTranslate && worthTranslating(text) && !likelySameLanguage(text, language);

  useEffect(() => {
    setResult(null);
    setShowOriginal(false);
    const node = ref.current;
    if (!eligible || !node || !text) return;
    let cancelled = false;
    const run = () => {
      translateText(text, language, "content")
        .then((r) => { if (!cancelled && r.translated) setResult(r); })
        .catch(() => { /* the original stays readable */ });
    };
    if (typeof IntersectionObserver === "undefined") {
      run();
      return () => { cancelled = true; };
    }
    // Only translate what the viewer actually scrolls to.
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        observer.disconnect();
        run();
      }
    }, { rootMargin: "200px" });
    observer.observe(node);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [text, language, eligible]);

  if (!text) return null;
  const translated = result && !showOriginal;
  return (
    <>
      <span ref={ref} className={className} translate="no" dir="auto">{translated ? result.text : text}</span>
      {result && note && (
        <span className="mt-1 block text-[11px] font-normal leading-tight text-muted-foreground">
          {showOriginal ? "Original" : "Translated by YAJ"}
          {" · "}
          <button
            type="button"
            className="font-semibold underline underline-offset-2"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShowOriginal((v) => !v); }}
          >
            {showOriginal ? "See translation" : "See Original"}
          </button>
        </span>
      )}
    </>
  );
}
