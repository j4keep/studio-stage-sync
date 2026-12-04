// YAJ Translator: optional translation inside a private conversation.
// Settings are per conversation and stay on this device. Original messages are never changed.
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Languages, X } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/i18n/I18nProvider";
import { LANGUAGES, languageNativeName } from "@/lib/locale-preferences";
import { likelySameLanguage, looksSensitive, translateText, worthTranslating, type TranslationResult } from "@/i18n/translate-client";

export type TranslatorSettings = {
  enabled: boolean;
  /** Language for incoming messages; null means the account's preferred language. */
  target: string | null;
  showOriginal: boolean;
  previewOutgoing: boolean;
  /** Language used to preview outgoing messages. */
  outgoingTarget: string;
};

const DEFAULTS: TranslatorSettings = { enabled: false, target: null, showOriginal: false, previewOutgoing: false, outgoingTarget: "es" };
const storageKey = (conversationId: string) => `yaj:translator:${conversationId}`;

export function useTranslatorSettings(conversationId: string | undefined) {
  const [settings, setSettings] = useState<TranslatorSettings>(DEFAULTS);
  useEffect(() => {
    if (!conversationId) return setSettings(DEFAULTS);
    try {
      setSettings({ ...DEFAULTS, ...JSON.parse(localStorage.getItem(storageKey(conversationId)) || "{}") });
    } catch {
      setSettings(DEFAULTS);
    }
  }, [conversationId]);
  const update = useCallback((patch: Partial<TranslatorSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (conversationId) {
        try { localStorage.setItem(storageKey(conversationId), JSON.stringify(next)); } catch { /* storage unavailable */ }
      }
      return next;
    });
  }, [conversationId]);
  return [settings, update] as const;
}

export function TranslatorButton({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${active ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}
      aria-label="YAJ Translator"
      title="YAJ Translator"
      aria-pressed={active}
    >
      <Languages className="h-4 w-4" />
    </button>
  );
}

function LanguageSelect({ id, value, onChange, preferred }: { id: string; value: string; onChange: (v: string) => void; preferred?: string }) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      translate="no"
      className="mt-2 w-full rounded-lg border border-border bg-background p-3 text-sm text-foreground"
    >
      {preferred && <option value="">{languageNativeName(preferred)} ★</option>}
      {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.native} ({l.label})</option>)}
    </select>
  );
}

export function TranslatorSheet({ open, onClose, settings, onChange }: {
  open: boolean;
  onClose: () => void;
  settings: TranslatorSettings;
  onChange: (patch: Partial<TranslatorSettings>) => void;
}) {
  const { language } = useI18n();
  if (!open) return null;
  const row = "flex items-center justify-between gap-4 py-3";
  return createPortal(
    <div className="fixed inset-0 z-[220] flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="YAJ Translator"
        className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-background p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-bold"><Languages className="h-5 w-5 text-primary" /> YAJ Translator</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-2 divide-y divide-border">
          <div className={row}>
            <label htmlFor="yaj-tr-enabled" className="text-sm font-semibold">Enable conversation translation</label>
            <Switch id="yaj-tr-enabled" checked={settings.enabled} onCheckedChange={(enabled) => onChange({ enabled })} />
          </div>
          <div className="py-3">
            <p className="text-sm font-semibold">Automatically detect incoming message language</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Always on. YAJ works out which language each message was written in.</p>
          </div>
          <div className="py-3">
            <label htmlFor="yaj-tr-target" className="text-sm font-semibold">Translate incoming messages into</label>
            <p className="mt-0.5 text-xs text-muted-foreground">★ is your preferred language. Pick another one for this conversation if you like.</p>
            <LanguageSelect id="yaj-tr-target" value={settings.target ?? ""} preferred={language} onChange={(v) => onChange({ target: v || null })} />
          </div>
          <div className={row}>
            <label htmlFor="yaj-tr-original" className="text-sm font-semibold">Show original message</label>
            <Switch id="yaj-tr-original" checked={settings.showOriginal} onCheckedChange={(showOriginal) => onChange({ showOriginal })} />
          </div>
          <div className="py-3">
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="yaj-tr-preview" className="text-sm font-semibold">Preview my messages in their language before sending</label>
              <Switch id="yaj-tr-preview" checked={settings.previewOutgoing} onCheckedChange={(previewOutgoing) => onChange({ previewOutgoing })} />
            </div>
            {settings.previewOutgoing && (
              <LanguageSelect id="yaj-tr-outgoing" value={settings.outgoingTarget} onChange={(outgoingTarget) => onChange({ outgoingTarget })} />
            )}
          </div>
        </div>

        <p className="mt-3 rounded-xl bg-muted p-3 text-xs leading-relaxed text-muted-foreground">
          When translation is on, the text of messages you translate is sent to YAJ's AI translation service. It is not saved there and the original message is never changed. Attachments, call invitations, passwords and verification codes are not translated.
        </p>

        {settings.enabled && (
          <button
            type="button"
            onClick={() => { onChange({ enabled: false }); onClose(); }}
            className="mt-3 w-full rounded-xl border border-border py-3 text-sm font-semibold text-destructive"
          >
            Disable translation
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** A message bubble's text, with automatic or on-request translation. */
export function TranslatableMessage({ text, isMine, settings }: { text: string; isMine: boolean; settings: TranslatorSettings }) {
  const { language } = useI18n();
  const target = settings.target || language;
  const [result, setResult] = useState<TranslationResult | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const [showOriginal, setShowOriginal] = useState(false);
  const canTranslate = worthTranslating(text);
  const auto = settings.enabled && !isMine && canTranslate && !looksSensitive(text) && !likelySameLanguage(text, target);

  const run = useCallback(() => {
    setState("loading");
    translateText(text, target, "message")
      .then((r) => { setResult(r); setState("idle"); })
      .catch(() => setState("failed"));
  }, [text, target]);

  useEffect(() => {
    setResult(null);
    setShowOriginal(false);
    setState("idle");
    if (auto) run();
  }, [auto, run]);

  const translated = !!result?.translated;
  const body = "whitespace-pre-wrap break-words text-sm";
  const meta = `mt-1 text-[10px] ${isMine ? "text-primary-foreground/70" : "text-muted-foreground"}`;
  return (
    <>
      <p className={body} translate="no" dir="auto">{translated && !showOriginal ? result.text : text}</p>
      {translated && settings.showOriginal && !showOriginal && (
        <p className={`${body} mt-1 border-t border-current/20 pt-1 opacity-70`} translate="no" dir="auto">{text}</p>
      )}
      {translated && (
        <p className={meta}>
          {showOriginal ? "Original" : "Translated by YAJ"}
          {" · "}
          <button type="button" className="font-semibold underline" onClick={() => setShowOriginal((v) => !v)}>
            {showOriginal ? "See translation" : "See Original"}
          </button>
        </p>
      )}
      {!translated && canTranslate && state !== "loading" && !(result && !result.translated) && (
        <p className={meta}>
          {state === "failed" && <span>Couldn't translate. </span>}
          <button type="button" className="font-semibold underline" onClick={run}>
            {state === "failed" ? "Try again" : "Translate"}
          </button>
        </p>
      )}
      {state === "loading" && <p className={meta}>Translating…</p>}
    </>
  );
}

/** Lets the sender see their draft in the other person's language and choose which to send. */
export function OutgoingPreview({ draft, settings, onUse }: { draft: string; settings: TranslatorSettings; onUse: (text: string) => void }) {
  const [preview, setPreview] = useState<{ source: string; text: string } | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const text = draft.trim();
  useEffect(() => {
    if (preview && preview.source !== text && preview.text !== text) setPreview(null);
  }, [text, preview]);
  if (!settings.previewOutgoing || !worthTranslating(text)) return null;
  const name = languageNativeName(settings.outgoingTarget);
  return (
    <div className="mb-2 rounded-xl border border-border bg-card p-2.5 text-xs">
      {preview && preview.source === text ? (
        <>
          <p className="text-muted-foreground"><span translate="no">{name}</span></p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground" translate="no" dir="auto">{preview.text}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className="rounded-full bg-primary px-3 py-1.5 font-bold text-primary-foreground" onClick={() => onUse(preview.text)}>
              Use translation
            </button>
            <button type="button" className="rounded-full border border-border px-3 py-1.5 font-semibold" onClick={() => setPreview(null)}>
              Keep original
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          disabled={state === "loading"}
          className="font-semibold text-primary underline disabled:opacity-60"
          onClick={() => {
            setState("loading");
            translateText(text, settings.outgoingTarget, "message")
              .then((r) => { setPreview({ source: text, text: r.text }); setState("idle"); })
              .catch(() => setState("failed"));
          }}
        >
          {state === "loading" ? "Translating…" : state === "failed" ? "Couldn't translate. Try again" : "Preview translation"}
          <span translate="no"> · {name}</span>
        </button>
      )}
    </div>
  );
}
