// YAJ live broadcast — waiting-room "doorman".
// Lightweight Supabase realtime channel that gates LiveKit room entry.
// Does NOT touch LiveKit, recording, editor, or export.
//
// Channel:  `podcast-door:${sessionId}`
// Events:
//   guest -> host:  { type: "request", reqId, name, password? }
//   host  -> guest: { type: "decision", reqId, accepted: boolean, reason?: string }
//   host  -> all:   { type: "policy", visibility, requiresPassword }

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { RoomVisibility, PodcastSecurity } from "./PodcastInviteSheet";
import { stageAction } from "@/lib/live-stage";

export type PendingRequest = {
  reqId: string;
  name: string;
  password?: string;
  requestType?: "guest" | "call-in";
  ts: number;
};

export type DoormanStatus =
  | "idle"
  | "requesting"
  | "rejected"
  | "accepted"
  | "needs-password"
  | "ended";

type Args = {
  sessionId: string;
  isHost: boolean;
  displayName: string;
  security?: PodcastSecurity;
};

type OutMsg = { type: string; [k: string]: any };

export function usePodcastDoorman({ sessionId, isHost, displayName, security }: Args) {
  const [status, setStatus] = useState<DoormanStatus>(isHost ? "accepted" : "idle");
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [policy, setPolicy] = useState<{ visibility: RoomVisibility; requiresPassword: boolean }>({
    visibility: "public",
    requiresPassword: false,
  });
  const [rejectReason, setRejectReason] = useState<string | null>(null);
  const [forceMuteTick, setForceMuteTick] = useState(0);
  const [screening, setScreening] = useState(false);

  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const subscribedRef = useRef(false);
  const queueRef = useRef<OutMsg[]>([]);
  const reqIdRef = useRef<string>(crypto.randomUUID());

  const secRef = useRef(security);
  useEffect(() => { secRef.current = security; }, [security]);
  const nameRef = useRef(displayName);
  useEffect(() => { nameRef.current = displayName; }, [displayName]);

  const send = useCallback((payload: OutMsg) => {
    const ch = channelRef.current;
    if (!ch || !subscribedRef.current) {
      queueRef.current.push(payload);
      return;
    }
    try {
      ch.send({ type: "broadcast", event: "msg", payload });
    } catch {
      // re-queue and retry shortly
      queueRef.current.push(payload);
    }
  }, []);

  const flushQueue = useCallback(() => {
    const ch = channelRef.current;
    if (!ch || !subscribedRef.current) return;
    const q = queueRef.current.splice(0);
    q.forEach((p) => {
      try { ch.send({ type: "broadcast", event: "msg", payload: p }); } catch {}
    });
  }, []);

  useEffect(() => {
    subscribedRef.current = false;
    const ch = supabase.channel(`podcast-door:${sessionId}`, {
      config: { broadcast: { self: false, ack: true } },
    });
    channelRef.current = ch;

    ch.on("broadcast", { event: "msg" }, (payload) => {
      const data = payload.payload as any;
      if (!data?.type) return;

      if (isHost) {
        if (data.type === "request") {
          setPending((p) => {
            if (p.some((x) => x.reqId === data.reqId)) return p;
            return [...p, {
              reqId: data.reqId,
              name: data.name || "Guest",
              password: data.password,
              requestType: data.requestType === "call-in" ? "call-in" : "guest",
              ts: Date.now(),
            }];
          });
          // Acknowledge with current policy so guests in a stale state can recover.
          const sec = secRef.current;
          send({
            type: "policy",
            visibility: sec?.visibility || "public",
            requiresPassword: sec?.visibility === "password",
          });
        }
      } else {
        if (data.type === "policy") {
          setPolicy({ visibility: data.visibility, requiresPassword: !!data.requiresPassword });
        }
        if (data.type === "decision" && data.reqId === reqIdRef.current) {
          if (data.accepted) {
            setStatus("accepted");
            setRejectReason(null);
          } else {
            setStatus("rejected");
            setRejectReason(data.reason || "Host declined your request");
          }
        }
        if (data.type === "ended") {
          setStatus("ended");
          setRejectReason(data.reason || "Host ended the session");
        }
        if (data.type === "kicked" && data.target === nameRef.current) {
          setStatus("ended");
          setRejectReason(data.reason || "Removed by host");
        }
        if (data.type === "force-mute" && data.target === nameRef.current) {
          setForceMuteTick((t) => t + 1);
        }
        if (data.type === "screen-start" && data.reqId === reqIdRef.current) {
          setScreening(true);
        }
        if (data.type === "screen-stop" && data.reqId === reqIdRef.current) {
          setScreening(false);
        }
      }
    });

    ch.subscribe((s) => {
      if (s === "SUBSCRIBED") {
        subscribedRef.current = true;
        if (isHost) {
          const sec = secRef.current;
          send({
            type: "policy",
            visibility: sec?.visibility || "public",
            requiresPassword: sec?.visibility === "password",
          });
        }
        flushQueue();
      } else if (s === "CLOSED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT") {
        subscribedRef.current = false;
      }
    });

    // Periodic flush in case network hiccups stranded messages.
    const flushTimer = window.setInterval(flushQueue, 1500);

    return () => {
      window.clearInterval(flushTimer);
      subscribedRef.current = false;
      supabase.removeChannel(ch);
      channelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, isHost]);

  // host: re-broadcast policy when it changes
  useEffect(() => {
    if (!isHost || !security) return;
    send({
      type: "policy",
      visibility: security.visibility,
      requiresPassword: security.visibility === "password",
    });
  }, [isHost, security?.visibility, security?.password, send]);

  /* ---------- guest actions ---------- */
  const requestJoin = useCallback((password?: string, requestType: "guest" | "call-in" = "guest") => {
    if (isHost) return;
    setStatus("requesting");
    setRejectReason(null);
    // The server records who is asking before the host hears about it, so the host's answer applies to this account.
    void stageAction("request", sessionId, {
      kind: requestType === "call-in" ? "call_in" : "guest",
      requestId: reqIdRef.current,
    }).finally(() => {
      send({
        type: "request",
        reqId: reqIdRef.current,
        name: displayName,
        password,
        requestType,
      });
    });
  }, [isHost, displayName, send, sessionId]);

  /* ---------- host actions ---------- */
  const decide = useCallback((reqId: string, accepted: boolean, reason?: string) => {
    send({ type: "decision", reqId, accepted, reason });
    setPending((p) => p.filter((x) => x.reqId !== reqId));
  }, [send]);

  // The server admits (it holds the four-person stage limit); the guest is told only after it has answered.
  const admit = useCallback((reqId: string) => {
    setPending((p) => p.filter((x) => x.reqId !== reqId));
    void stageAction("admit", sessionId, { requestId: reqId }).then((res) => {
      if (!res.ok && res.reason === "stage_full") {
        send({ type: "decision", reqId, accepted: false, reason: "The broadcast stage is full" });
        return;
      }
      send({ type: "decision", reqId, accepted: true });
    });
  }, [send, sessionId]);

  const accept = useCallback((reqId: string) => {
    send({ type: "screen-stop", reqId });
    admit(reqId);
  }, [admit, send]);
  const reject = useCallback((reqId: string, reason?: string) => {
    send({ type: "screen-stop", reqId });
    void stageAction("decline", sessionId, { requestId: reqId });
    decide(reqId, false, reason);
  }, [decide, send, sessionId]);

  const startScreen = useCallback((reqId: string) => {
    if (!isHost) return;
    // The caller can only open their microphone once the server has allowed it.
    void stageAction("screen", sessionId, { requestId: reqId }).finally(() => send({ type: "screen-start", reqId }));
  }, [isHost, send, sessionId]);

  const stopScreen = useCallback((reqId: string) => {
    if (!isHost) return;
    send({ type: "screen-stop", reqId });
    void stageAction("unscreen", sessionId, { requestId: reqId });
  }, [isHost, send, sessionId]);

  const endSession = useCallback((reason?: string) => {
    if (!isHost) return;
    send({ type: "ended", reason: reason || "Host ended the session" });
    void stageAction("end", sessionId);
  }, [isHost, send, sessionId]);

  const forceMute = useCallback((targetName: string) => {
    if (!isHost) return;
    send({ type: "force-mute", target: targetName });
  }, [isHost, send]);

  const kick = useCallback((targetName: string, reason?: string, identity?: string) => {
    if (!isHost) return;
    send({ type: "kicked", target: targetName, reason: reason || "Removed by host" });
    // The server takes the pass away and disconnects them; the message above only updates their screen.
    if (identity) void stageAction("revoke", sessionId, { identity });
  }, [isHost, send, sessionId]);

  const validatePassword = useCallback((submitted?: string) => {
    const sec = secRef.current;
    if (!sec || sec.visibility !== "password") return true;
    return (submitted || "") === sec.password;
  }, []);

  // host-side auto-accept based on admission mode
  useEffect(() => {
    if (!isHost) return;
    const sec = secRef.current;
    const admission = sec?.admission ?? (sec?.visibility === "public" ? "auto" : "approval");
    if (admission !== "auto") return;
    if (pending.length === 0) return;
    pending.forEach((p) => {
      if (p.requestType === "call-in") return;
      if (sec?.visibility === "password" && !validatePassword(p.password)) {
        decide(p.reqId, false, "Wrong password");
      } else {
        admit(p.reqId);
      }
    });
  }, [pending, isHost, decide, admit, validatePassword]);

  return useMemo(() => ({
    status,
    requestId: reqIdRef.current,
    pending,
    policy,
    rejectReason,
    forceMuteTick,
    screening,
    requestJoin,
    accept,
    reject,
    startScreen,
    stopScreen,
    endSession,
    forceMute,
    kick,
    validatePassword,
  }), [status, pending, policy, rejectReason, forceMuteTick, screening, requestJoin, accept, reject, startScreen, stopScreen, endSession, forceMute, kick, validatePassword]);
}
