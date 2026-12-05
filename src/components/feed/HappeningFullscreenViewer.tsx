import { hasMeaningfulPlayback } from "@/lib/video-view-eligibility";
import TranslatedText from "@/components/TranslatedText";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, ExternalLink, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { happeningKindLabel, type HappeningItem } from "@/lib/happening-items";
import { recordUniqueVideoView } from "@/lib/unique-video-views";

/** Dedicated Happening-only vertical viewer; never mixes in regular feed items. */
export default function HappeningFullscreenViewer({
  items, startIndex, onClose,
}: { items: HappeningItem[]; startIndex: number; onClose: () => void }) {
  const navigate = useNavigate();
  const railRef = useRef<HTMLDivElement>(null);
  const recordedIdsRef = useRef<Set<string>>(new Set());
  const [index, setIndex] = useState(startIndex);
  const activeId = useRef(items[startIndex]?.id);
  const advanced = useRef(new Set<string>());
  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const sync = () => {
      rail.querySelectorAll<HTMLVideoElement>("video").forEach(video => {
        if (video.dataset.slide === String(index) && document.visibilityState === "visible") {
          void video.play().catch(() => {});
        } else video.pause();
      });
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => { document.removeEventListener("visibilitychange", sync); rail.querySelectorAll("video").forEach(v => v.pause()); };
  }, [index, items]);
  useEffect(() => {
    const next = items.findIndex(item => item.id === activeId.current);
    if (next >= 0 && next !== index) { setIndex(next); railRef.current?.children.item(next)?.scrollIntoView({block:"start",behavior:"instant"}); }
  }, [items]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("feed-nav-toggle", { detail: { hidden: true } }));
    const prior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prior;
      window.dispatchEvent(new CustomEvent("feed-nav-toggle", { detail: { hidden: false } }));
    };
  }, []);

  useEffect(() => {
    railRef.current?.children.item(startIndex)?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [startIndex]);

  const move = (next: number) => {
    const position = Math.max(0, Math.min(items.length - 1, next));
    railRef.current?.children.item(position)?.scrollIntoView({ block: "start", behavior: "smooth" });
    activeId.current = items[position]?.id;
    setIndex(position);
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black text-white" role="dialog" aria-modal="true" aria-label="Happening viewer">
      <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),1rem)]">
        <button onClick={onClose} aria-label="Close Happening viewer" className="rounded-full bg-black/60 p-3"><X className="h-5 w-5" /></button>
        <span className="rounded-full bg-black/60 px-4 py-2 text-sm font-bold">Happening · {index + 1} / {items.length}</span>
      </div>
      <div ref={railRef} className="h-full w-full snap-y snap-mandatory overflow-y-auto overscroll-contain scrollbar-hide"
        onScroll={(event) => {
          const el = event.currentTarget;
          if (el.clientHeight) { const next = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / el.clientHeight))); activeId.current=items[next]?.id;setIndex(next); }
        }}>
        {items.map((item, i) => (
          <section key={item.id} className="relative flex h-full w-full snap-start snap-always flex-col items-center justify-center overflow-hidden bg-black">
            {item.previewVideoUrl && Math.abs(i - index) <= 1 ? (
              <video key={item.id} src={item.previewVideoUrl} poster={item.coverUrl || undefined} controls playsInline data-slide={i} preload={i === index ? "auto" : "metadata"}
                onEnded={() => { if (i !== index || advanced.current.has(item.id) || i >= items.length-1) return; advanced.current.add(item.id); move(i+1); }}
                onTimeUpdate={(e) => {
                  const video = e.currentTarget;
                  if (i !== index || item.kind !== "post" || video.paused ||
                      !hasMeaningfulPlayback(video.currentTime, video.duration) || document.visibilityState !== "visible" ||
                      recordedIdsRef.current.has(item.id)) return;
                  recordedIdsRef.current.add(item.id);
                  void recordUniqueVideoView(item.sourceId, "post");
                }}
                className="absolute inset-0 h-full w-full object-contain" />
            ) : item.coverUrl ? (
              <img src={item.coverUrl} alt={item.title} className="absolute inset-0 h-full w-full object-contain" />
            ) : <div className="text-7xl opacity-30">YAJ</div>}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black via-black/50 to-transparent" />
            <div className="absolute inset-x-0 bottom-[max(env(safe-area-inset-bottom),2rem)] z-10 p-5">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/75">{happeningKindLabel(item.kind)}</p>
              <h2 className="mb-2 text-xl font-bold"><TranslatedText text={item.title} /></h2>
              {item.subtitle && <p className="mb-4 text-sm text-white/80">{item.subtitle}</p>}
              {(item.route || item.kind === "post") && (
                <button className="flex items-center gap-2 rounded-full bg-white px-5 py-3 text-sm font-bold text-black"
                  onClick={() => { onClose(); navigate(item.route || `/feed?post=${encodeURIComponent(item.sourceId)}`); }}>
                  Open {happeningKindLabel(item.kind)} <ExternalLink className="h-4 w-4" />
                </button>
              )}
            </div>
          </section>
        ))}
      </div>
      <div className="absolute right-4 top-1/2 z-20 flex -translate-y-1/2 flex-col gap-3">
        <button onClick={() => move(index - 1)} aria-label="Previous Happening" disabled={index === 0} className="rounded-full bg-black/55 p-3 disabled:opacity-30"><ArrowUp className="h-5 w-5" /></button>
        <button onClick={() => move(index + 1)} aria-label="Next Happening" disabled={index === items.length - 1} className="rounded-full bg-black/55 p-3 disabled:opacity-30"><ArrowUp className="h-5 w-5 rotate-180" /></button>
      </div>
    </div>
  );
}
