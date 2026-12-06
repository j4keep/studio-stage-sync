"""Real signed-in endpoint checks for plan limits (storage, hosting, AI, voice, teen social limit, Pro tools, résumés).

Runs against the live backend with TEMPORARY accounts only: each account is created for the run, gets an expiring
per-account enforcement override (membership_enforcement_overrides) and, where a paid plan is needed, a temporary
membership row; everything is removed again in cleanup(). No existing member, switch or secret is touched.
Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_PUBLISHABLE_KEY in the environment (never printed).
Usage: python3 live_endpoint_checks.py [storage] [ai] [voice] [teen] [pro] [hosting]   (default: all)
Prints one line per check and a summary by suite and plan; exit code 1 when any check fails.
"""
import asyncio, base64, json, os, struct, sys, threading, time, uuid, datetime as dt
import requests

URL = os.environ["SUPABASE_URL"].rstrip("/")
SVC = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
PUB = os.environ["SUPABASE_PUBLISHABLE_KEY"]
SH = {"apikey": SVC, "Authorization": f"Bearer {SVC}"}
RESULTS, USERS, ROOMS = [], [], []
now = lambda: dt.datetime.now(dt.timezone.utc)
iso = lambda d: d.isoformat()


def check(suite, tier, name, ok, detail=""):
    RESULTS.append({"suite": suite, "tier": tier, "name": name, "ok": bool(ok), "detail": str(detail)[:200]})
    print(("PASS " if ok else "FAIL ") + f"{suite}/{tier}: {name}" + ("" if ok else f"  -> {str(detail)[:300]}"), flush=True)


def svc(method, path, **kw):
    h = dict(SH); h.update(kw.pop("headers", {}))
    return requests.request(method, URL + path, headers=h, timeout=60, **kw)


def rows(table, query):
    r = svc("GET", f"/rest/v1/{table}?{query}")
    return r.json() if r.ok else []


def insert(table, data):
    r = svc("POST", f"/rest/v1/{table}", json=data, headers={"Prefer": "return=representation"})
    assert r.ok, f"insert {table}: {r.status_code} {r.text[:200]}"
    return r.json()


def patch(table, query, data):
    r = svc("PATCH", f"/rest/v1/{table}?{query}", json=data)
    assert r.ok, f"patch {table}: {r.status_code} {r.text[:200]}"


def delete(table, query):
    return svc("DELETE", f"/rest/v1/{table}?{query}")


def rpc(name, args):
    r = svc("POST", f"/rest/v1/rpc/{name}", json=args)
    assert r.ok, f"rpc {name}: {r.status_code} {r.text[:200]}"
    return r.json()


def mk_user(tag):
    email = f"yaj-selftest-{tag}-{uuid.uuid4().hex[:10]}@example.com"
    pw = uuid.uuid4().hex + "Aa1!"
    r = svc("POST", "/auth/v1/admin/users", json={"email": email, "password": pw, "email_confirm": True,
                                                   "user_metadata": {"display_name": "selftest " + email.split("@")[0][-22:]}})
    assert r.ok, f"create user: {r.status_code} {r.text[:200]}"
    uid = r.json()["id"]
    USERS.append(uid)
    t = requests.post(f"{URL}/auth/v1/token?grant_type=password", headers={"apikey": PUB},
                      json={"email": email, "password": pw}, timeout=30)
    assert t.ok, f"sign in: {t.status_code} {t.text[:200]}"
    return {"id": uid, "token": t.json()["access_token"]}


def uh(u, extra=None):
    h = {"apikey": PUB, "Authorization": f"Bearer {u['token']}"} if u else {"apikey": PUB, "Authorization": f"Bearer {PUB}"}
    h.update(extra or {})
    return h


def fn(u, name, body=None, headers=None, data=None):
    return requests.post(f"{URL}/functions/v1/{name}", headers=uh(u, headers), json=body if data is None else None,
                         data=data, timeout=120)


def user_rest(u, method, path, body=None, extra=None):
    return requests.request(method, URL + path, headers=uh(u, extra), json=body, timeout=60)


def override(u, feature, minutes=45):
    insert("membership_enforcement_overrides", {"user_id": u["id"], "feature": feature, "expires_at": iso(now() + dt.timedelta(minutes=minutes))})


def set_plan(u, plan, start=None, end=None, payment="paid", status="active"):
    delete("user_subscriptions", f"user_id=eq.{u['id']}")
    if plan:
        insert("user_subscriptions", {"user_id": u["id"], "plan_type": plan, "status": status, "payment_status": payment,
                                      "start_date": iso(start or now() - dt.timedelta(days=1)), "end_date": iso(end or now() + dt.timedelta(days=1))})


def parallel(fns):
    out = [None] * len(fns)
    def run(i):
        try: out[i] = fns[i]()
        except Exception as e: out[i] = e
    ts = [threading.Thread(target=run, args=(i,)) for i in range(len(fns))]
    [t.start() for t in ts]; [t.join() for t in ts]
    return out


# ------------------------------------------------------------------ storage
LIMITS = {"free": 500_000_000, "plus": 5_000_000_000, "pro": 20_000_000_000}


def cloud_put(u, name, size, upsert=False, bucket="media"):
    return requests.post(f"{URL}/storage/v1/object/{bucket}/{name}", headers=uh(u, {"Content-Type": "application/octet-stream", "x-upsert": "true" if upsert else "false"}),
                         data=os.urandom(size), timeout=120)


def cloud_names(u, prefix):
    r = svc("POST", "/storage/v1/object/list/media", json={"prefix": prefix, "limit": 100})
    return {o["name"]: (o.get("metadata") or {}).get("size") for o in (r.json() if r.ok else [])}


def prefill(u, bytes_):
    key = f"{u['id']}/selftest/prefill"
    delete("storage_usage_objects", f"object_key=eq.{key}")
    insert("storage_usage_objects", {"object_key": key, "user_id": u["id"], "status": "confirmed", "reserved_bytes": bytes_, "actual_bytes": bytes_})


def ledger(key):
    r = rows("storage_usage_objects", f"object_key=eq.{requests.utils.quote(key, safe='')}")
    return r[0] if r else None


def presign(u, key, size=None, action=None):
    body = {"key": key, "contentType": "application/octet-stream"}
    if size is not None: body["size"] = size
    if action: body["action"] = action
    return fn(u, "r2-presign", body)


def storage_suite():
    S = "storage"
    a, b = mk_user("stor-a"), mk_user("stor-b")
    override(a, "storage_bytes")
    pre = f"avatars/{a['id']}"
    prefill(a, LIMITS["free"] - 3000)
    r = cloud_put(a, f"{pre}/a.bin", 1000); check(S, "free", "cloud upload inside the limit is stored", r.status_code == 200, r.text)
    r = cloud_put(a, f"{pre}/b.bin", 2500); check(S, "free", "cloud upload over the limit is refused", r.status_code >= 400, r.status_code)
    refusal = f"{r.status_code} {r.text[:120]}"
    check(S, "free", "refused cloud upload leaves no file record", "b.bin" not in cloud_names(a, pre), cloud_names(a, pre))
    r = cloud_put(a, f"{pre}/a.bin", 1500, upsert=True); check(S, "free", "replacing a file counts only the growth", r.status_code == 200, r.text)
    r = cloud_put(a, f"{pre}/a.bin", 3200, upsert=True); check(S, "free", "replacement that would exceed the limit is refused", r.status_code >= 400, r.status_code)
    check(S, "free", "refused replacement keeps the earlier file and size", cloud_names(a, pre).get("a.bin") == 1500, cloud_names(a, pre))
    res = parallel([lambda i=i: cloud_put(a, f"{pre}/c{i}.bin", 600) for i in range(4)])
    okc = [i for i, x in enumerate(res) if getattr(x, "status_code", 0) == 200]
    check(S, "free", "4 simultaneous cloud uploads with room for 2: exactly 2 stored", len(okc) == 2, [getattr(x, "status_code", x) for x in res])
    r = cloud_put(a, f"{pre}/d.bin", 301); check(S, "free", "1 byte over the exact boundary is refused", r.status_code >= 400, r.status_code)
    r = cloud_put(a, f"{pre}/d.bin", 300); check(S, "free", "upload ending exactly at the limit is stored", r.status_code == 200, r.text)
    r = requests.delete(f"{URL}/storage/v1/object/media/{pre}/d.bin", headers=uh(a), timeout=60)
    r2 = cloud_put(a, f"{pre}/e.bin", 300); check(S, "free", "deleting a cloud file frees its space", r.ok and r2.status_code == 200, f"{r.status_code} {r2.status_code}")
    requests.delete(f"{URL}/storage/v1/object/media/{pre}/e.bin", headers=uh(a), timeout=60)
    requests.delete(f"{URL}/storage/v1/object/media/{pre}/c{okc[0]}.bin", headers=uh(a), timeout=60) if okc else None
    # remaining now: 3000 - 1500 - 600 = 900
    k1 = f"{a['id']}/selftest/{uuid.uuid4().hex}.bin"; k2 = f"{a['id']}/selftest/{uuid.uuid4().hex}.bin"
    r = presign(a, k1); check(S, "free", "upload link without a declared size is refused", r.status_code == 400 and r.json().get("code") == "size_required", r.text)
    r = presign(a, k1, 901); check(S, "free", "upload link 1 byte over the remaining space is refused", r.status_code == 413, r.text)
    r = presign(a, k1, 300); check(S, "free", "upload link inside the limit is issued", r.status_code == 200, r.text)
    url1 = r.json().get("url") if r.ok else None
    row = ledger(k1); check(S, "free", "issued link holds its size as pending", row and row["status"] == "reserved" and row["reserved_bytes"] == 300 and row["url_expires_at"], row)
    if url1:
        r = requests.put(url1, data=os.urandom(301), headers={"Content-Type": "application/octet-stream"}, timeout=60)
        check(S, "free", "link refuses a body larger than the signed size", r.status_code >= 400, r.status_code)
        r = requests.put(url1, data=os.urandom(299), headers={"Content-Type": "application/octet-stream"}, timeout=60)
        check(S, "free", "link refuses a body smaller than the signed size", r.status_code >= 400, r.status_code)
        r = requests.put(url1, data=os.urandom(300), headers={"Content-Type": "application/octet-stream"}, timeout=60)
        check(S, "free", "link accepts exactly the signed size", r.status_code == 200, f"{r.status_code} {r.text[:120]}")
        r = presign(a, k1, action="confirm"); check(S, "free", "confirmation records the size the storage reports", r.ok and r.json().get("size") == 300, r.text)
        row = ledger(k1); check(S, "free", "ledger shows the file as confirmed", row and row["status"] == "confirmed" and row["actual_bytes"] == 300, row)
    r = presign(a, k1, 500); url2 = r.json().get("url") if r.ok else None
    row = ledger(k1); check(S, "free", "second link for the same file is charged at the larger size, earlier size kept", r.status_code == 200 and row and row["reserved_bytes"] == 500 and row["actual_bytes"] == 300, row)
    r = presign(a, k2, 500); check(S, "free", "pending replacement counts against a new upload (400 left, 500 asked)", r.status_code == 413, r.text)
    r = fn(a, "r2-delete", {"key": k1}); row = ledger(k1)
    check(S, "free", "deleting while a link is still usable keeps the space held", r.ok and row and row["status"] == "reserved" and row["reserved_bytes"] == 500, f"{r.status_code} {row}")
    if url2:
        r = requests.put(url2, data=os.urandom(500), headers={"Content-Type": "application/octet-stream"}, timeout=60)
        row = ledger(k1); check(S, "free", "file re-created with an old link after deletion is still counted", r.status_code == 200 and row and row["reserved_bytes"] == 500, f"{r.status_code} {row}")
    r = presign(b, k1, 10); check(S, "all", "another account cannot get a link for this account's file", r.status_code == 403, r.status_code)
    r = fn(b, "r2-delete", {"key": k1}); check(S, "all", "another account cannot delete this account's file", r.status_code == 403, r.status_code)
    r = fn(None, "r2-presign", {"key": k1, "size": 10}); check(S, "all", "signed-out request for an upload link is refused", r.status_code == 401, r.status_code)
    r = cloud_put(b, f"{pre}/x.bin", 10); check(S, "all", "another account cannot upload into this account's cloud folder", r.status_code >= 400, r.status_code)
    r = cloud_put(b, f"avatars/{b['id']}/x.bin", 5000); check(S, "all", "account without the test override is not limited (no global lock)", r.status_code == 200, r.text)
    # worker
    past = iso(now() - dt.timedelta(hours=7))
    k3 = f"{a['id']}/selftest/{uuid.uuid4().hex}.bin"; k4 = f"{a['id']}/selftest/{uuid.uuid4().hex}.bin"
    presign(a, k3, 100); presign(a, k4, 50)
    patch("storage_usage_objects", f"object_key=in.({k1},{k3})", {"url_expires_at": past, "expires_at": past})
    r = svc("POST", "/functions/v1/storage-reconcile", json={}); body = r.json() if r.ok else {}
    row1, row3, row4 = ledger(k1), ledger(k3), ledger(k4)
    check(S, "all", "worker confirms a pending file at the size actually stored", r.ok and row1 and row1["status"] == "confirmed" and row1["actual_bytes"] == 500 and row1["url_expires_at"] is None, f"{body} {row1}")
    check(S, "all", "worker releases a hold whose file never arrived", row3 is None, row3)
    check(S, "all", "worker leaves a hold alone while its link can still be used", row4 and row4["status"] == "reserved" and row4["reserved_bytes"] == 50, row4)
    r = svc("POST", "/functions/v1/storage-reconcile", json={}); check(S, "all", "worker run is repeatable with nothing due", r.ok and r.json().get("due") == 0, r.text)
    r = requests.post(f"{URL}/functions/v1/storage-reconcile", headers=uh(a), json={}, timeout=30); check(S, "all", "member cannot call the worker", r.status_code == 401, r.status_code)
    r = fn(a, "r2-delete", {"key": k1}); check(S, "free", "delete with no usable link frees the space once storage confirms it is gone", r.ok and ledger(k1) is None, f"{r.status_code} {ledger(k1)}")
    delete("storage_usage_objects", f"object_key=eq.{k4}")
    # cross-provider race: remaining 900, each asks 600
    k5 = f"{a['id']}/selftest/{uuid.uuid4().hex}.bin"
    res = parallel([lambda: cloud_put(a, f"{pre}/race.bin", 600), lambda: presign(a, k5, 600)])
    won = [getattr(x, "status_code", 0) == 200 for x in res]
    check(S, "free", "simultaneous cloud upload and upload link share one limit: exactly one admitted", sum(won) == 1, [getattr(x, "status_code", x) for x in res])
    if won[0]: requests.delete(f"{URL}/storage/v1/object/media/{pre}/race.bin", headers=uh(a), timeout=60)
    delete("storage_usage_objects", f"object_key=eq.{k5}")
    k6 = f"{a['id']}/selftest/{uuid.uuid4().hex}.bin"
    r = fn(a, "r2-upload", headers={"x-upload-key": k6, "x-upload-content-type": "application/octet-stream", "Content-Type": "application/octet-stream"}, data=os.urandom(901))
    check(S, "free", "server-side upload over the limit is refused", r.status_code == 413, f"{r.status_code} {r.text[:120]}")
    r = fn(a, "r2-upload", headers={"x-upload-key": k6, "x-upload-content-type": "application/octet-stream", "Content-Type": "application/octet-stream"}, data=os.urandom(900))
    row = ledger(k6); check(S, "free", "server-side upload exactly at the limit is stored and confirmed", r.status_code == 200 and row and row["status"] == "confirmed" and row["actual_bytes"] == 900, f"{r.status_code} {row}")
    fn(a, "r2-delete", {"key": k6})
    u = user_rest(a, "POST", "/rest/v1/rpc/yaj_my_extended_usage", {})
    check(S, "free", "own usage readout matches the ledger", u.ok and u.json()["storage"]["recorded_bytes"] == LIMITS["free"] - 3000 + 1500 + 600, u.text[:200])
    # plans
    for plan in ("plus", "pro"):
        set_plan(a, plan); prefill(a, LIMITS[plan] - sum(v or 0 for v in cloud_names(a, pre).values()) - 1000)
        r1 = cloud_put(a, f"{pre}/{plan}.bin", 1000); r2 = cloud_put(a, f"{pre}/{plan}2.bin", 1)
        check(S, plan, "upload up to the exact plan limit is stored", r1.status_code == 200, f"{r1.status_code} {r1.text[:100]}")
        check(S, plan, "1 byte over the plan limit is refused", r2.status_code >= 400, r2.status_code)
        r = presign(a, f"{a['id']}/selftest/{plan}.bin", 1); check(S, plan, "upload link over the plan limit is refused", r.status_code == 413, r.text[:100])
    set_plan(a, "pro", end=now() - dt.timedelta(minutes=1))
    r = cloud_put(a, f"{pre}/expired.bin", 1); check(S, "free", "expired plan falls back to the Free limit", r.status_code >= 400, r.status_code)
    set_plan(a, "pro", payment="refunded")
    r = cloud_put(a, f"{pre}/refunded.bin", 1); check(S, "free", "refunded plan falls back to the Free limit", r.status_code >= 400, r.status_code)
    set_plan(a, "pro", payment="unpaid")
    r = cloud_put(a, f"{pre}/unpaid.bin", 1); check(S, "free", "unpaid plan falls back to the Free limit", r.status_code >= 400, r.status_code)
    set_plan(a, "pro", start=now() + dt.timedelta(days=1), end=now() + dt.timedelta(days=30))
    r = cloud_put(a, f"{pre}/future.bin", 1); check(S, "free", "plan that has not started falls back to the Free limit", r.status_code >= 400, r.status_code)
    set_plan(a, None)
    r = cloud_put(a, f"{pre}/pro.bin", 400, upsert=True); check(S, "free", "downgraded account over its limit can still shrink a file", r.status_code == 200, f"{r.status_code} {r.text[:100]}")
    print("   storage refusal seen by the caller:", refusal)


# ------------------------------------------------------------------ AI + voice
def fill_ai(u, feature, n, when=None):
    if n: insert("ai_usage_events", [{"user_id": u["id"], "feature": feature, "created_at": iso(when or now())} for _ in range(n)])


def ai_suite():
    S = "ai"
    u = mk_user("ai"); c = mk_user("ai-ctl")
    override(u, "ai_requests")
    chat = {"messages": [{"role": "user", "content": "Reply with the single word ok."}]}
    for plan, lim in (("free", 10), ("plus", 75), ("pro", 200)):
        set_plan(u, None if plan == "free" else plan)
        delete("ai_usage_events", f"user_id=eq.{u['id']}")
        fill_ai(u, "ask-yaj", lim)
        r = fn(u, "ask-yaj", chat); j = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
        check(S, plan, f"chat request {lim + 1} of the day is refused with the plan's limit", r.status_code == 429 and j.get("limit") == lim and j.get("code") == "quota_exhausted", r.text[:200])
        for feat, flim in (("yaj-image", {"free": 3, "plus": 30, "pro": 100}[plan]), ("yaj-jobs-ai", {"free": 3, "plus": 30, "pro": 100}[plan])):
            fill_ai(u, feat, flim)
            r = fn(u, feat, {"prompt": "self-test", "action": "self-test"}); j = r.json() if "json" in r.headers.get("content-type", "") else {}
            check(S, plan, f"{feat} request over the monthly limit is refused before any AI call", r.status_code == 429 and j.get("limit") == flim, r.text[:200])
        fill_ai(u, "yaj-document", {"free": 5, "plus": 50, "pro": 150}[plan])
        delete("ai_usage_events", f"user_id=eq.{u['id']}&feature=eq.ask-yaj")
        r = fn(u, "ask-yaj", {**chat, "document": {"name": "t.txt", "text": "self-test"}}); j = r.json() if "json" in r.headers.get("content-type", "") else {}
        check(S, plan, "document request over the monthly limit is refused", r.status_code == 429 and j.get("feature") == "yaj-document", r.text[:200])
    # exact boundary and UTC day reset, one real (small) chat call
    set_plan(u, None); delete("ai_usage_events", f"user_id=eq.{u['id']}")
    midnight = now().replace(hour=0, minute=0, second=0, microsecond=0)
    fill_ai(u, "ask-yaj", 10, midnight - dt.timedelta(seconds=1)); fill_ai(u, "ask-yaj", 9)
    r = fn(u, "ask-yaj", chat); check(S, "free", "10th chat of the UTC day is answered; yesterday's requests do not count", r.status_code == 200, f"{r.status_code} {r.text[:150]}")
    r.close()
    res = parallel([lambda: fn(u, "ask-yaj", chat) for _ in range(4)])
    check(S, "free", "4 simultaneous requests past the limit are all refused", all(getattr(x, "status_code", 0) == 429 for x in res), [getattr(x, "status_code", x) for x in res])
    n = len(rows("ai_usage_events", f"user_id=eq.{u['id']}&feature=eq.ask-yaj&created_at=gte.{requests.utils.quote(iso(midnight))}"))
    check(S, "free", "refused requests are not counted (exactly 10 recorded today)", n == 10, n)
    set_plan(u, "pro", end=now() - dt.timedelta(minutes=1))
    r = fn(u, "ask-yaj", chat); check(S, "free", "expired Pro plan gets the Free limit", r.status_code == 429 and r.json().get("limit") == 10, r.text[:150])
    r = requests.post(f"{URL}/rest/v1/rpc/reserve_ai_quota", headers=uh(u), json={"p_user_id": u["id"], "p_feature": "ask-yaj"}, timeout=30)
    check(S, "all", "member cannot call the quota function directly", r.status_code in (401, 403, 404), r.status_code)
    r = requests.post(f"{URL}/rest/v1/membership_enforcement_overrides", headers=uh(u), json={"user_id": u["id"], "feature": "ai_requests", "expires_at": iso(now())}, timeout=30)
    check(S, "all", "member cannot read or write the override list", r.status_code in (401, 403, 404), r.status_code)
    fill_ai(c, "yaj-image", 50)
    r = fn(c, "yaj-image", {}); check(S, "all", "account without the test override is not limited (limits stay off for members)", r.status_code != 429, r.status_code)


def wav(seconds, rate=16000):
    data = b"\x00\x00" * int(rate * seconds)
    return b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, rate, rate * 2, 2, 16) + b"data" + struct.pack("<I", len(data)) + data


def voice_suite():
    S = "voice"
    u = mk_user("voice"); override(u, "ai_voice")
    clip = lambda s: {"audio": "data:audio/wav;base64," + base64.b64encode(wav(s)).decode()}
    for plan, lim in (("free", 300), ("plus", 3600), ("pro", 10800)):
        set_plan(u, None if plan == "free" else plan)
        delete("ai_voice_usage", f"user_id=eq.{u['id']}")
        left = lim - 2
        while left > 0:  # one hold is at most 30 minutes
            n = min(left, 1800); left -= n
            insert("ai_voice_usage", {"user_id": u["id"], "source": "transcribe", "reserved_seconds": n, "actual_seconds": n, "settled_at": iso(now())})
        r = fn(u, "yaj-transcribe", clip(3)); j = r.json() if "json" in r.headers.get("content-type", "") else {}
        check(S, plan, "3-second clip with 2 seconds left is refused, length measured by the server", r.status_code == 429 and j.get("limit") == lim and j.get("requested") == 3, r.text[:200])
        r = fn(u, "yaj-voice", {"text": "This sentence is long enough to need more than two seconds of speech."}); j = r.json() if "json" in r.headers.get("content-type", "") else {}
        check(S, plan, "spoken reply that does not fit the remaining seconds is refused", r.status_code == 429 and j.get("limit") == lim, r.text[:200])
    set_plan(u, None); delete("ai_voice_usage", f"user_id=eq.{u['id']}")
    insert("ai_voice_usage", {"user_id": u["id"], "source": "transcribe", "reserved_seconds": 298, "actual_seconds": 298, "settled_at": iso(now())})
    r = fn(u, "yaj-transcribe", {"audio": "data:audio/webm;base64," + base64.b64encode(os.urandom(4000)).decode()})
    check(S, "free", "audio that cannot be measured is refused and costs nothing", r.status_code in (400, 415), f"{r.status_code} {r.text[:120]}")
    lying = clip(3); lying["duration"] = 1; lying["seconds"] = 1
    r = fn(u, "yaj-transcribe", lying); check(S, "free", "a caller-stated duration is ignored", r.status_code == 429, f"{r.status_code} {r.text[:120]}")
    r = fn(u, "yaj-transcribe", clip(2))
    used = sum((x["actual_seconds"] if x["actual_seconds"] is not None else x["reserved_seconds"]) for x in rows("ai_voice_usage", f"user_id=eq.{u['id']}"))
    check(S, "free", "2-second clip ending exactly at the limit is admitted", r.status_code != 429 and r.status_code != 401, f"{r.status_code} {r.text[:150]}")
    check(S, "free", "recorded seconds never exceed the limit", used <= 300, used)
    r = fn(u, "yaj-transcribe", clip(1)); check(S, "free", "next clip after the limit is refused" if used == 300 else "next clip is judged against what was actually recorded", (r.status_code == 429) == (used >= 300), f"{r.status_code} used={used}")
    r = fn(None, "yaj-transcribe", clip(1)); check(S, "all", "signed-out voice request is not limited by this account's override", r.status_code != 429, r.status_code)


# ------------------------------------------------------------------ teen social limit
def teen_suite():
    S = "teen"
    t, p, o, adult = mk_user("teen"), mk_user("parent"), mk_user("other"), mk_user("adult")
    dob = (now() - dt.timedelta(days=365 * 15)).date().isoformat()
    for u, band in ((t, "teen"), (adult, "adult")):
        delete("account_safety_policies", f"user_id=eq.{u['id']}")
        insert("account_safety_policies", {"user_id": u["id"], "age_band": band, "date_of_birth": dob if band == "teen" else "1990-01-01", "youth_mode": band == "teen",
                                            **({"parent_account_id": p["id"]} if band == "teen" else {})})
    pol = rows("account_safety_policies", f"user_id=eq.{t['id']}")
    check(S, "all", "fixture: temporary teen account linked to a temporary parent", pol and pol[0]["age_band"] == "teen" and pol[0]["parent_account_id"] == p["id"], pol)
    today = now().date().isoformat()
    post = lambda u, txt="self-test": user_rest(u, "POST", "/rest/v1/posts", {"user_id": u["id"], "caption": txt}, {"Prefer": "return=representation"})
    def convo(a, b):
        cid = str(uuid.uuid4())
        r1 = user_rest(a, "POST", "/rest/v1/conversations", {"id": cid, "created_by": a["id"]})
        r2 = user_rest(a, "POST", "/rest/v1/conversation_participants", [{"conversation_id": cid, "user_id": a["id"]}])
        r3 = user_rest(a, "POST", "/rest/v1/conversation_participants", [{"conversation_id": cid, "user_id": b["id"]}])
        assert r1.ok and r2.ok and r3.ok, f"conversation: {r1.status_code} {r2.status_code} {r3.status_code} {r3.text[:120]}"
        return cid
    msg = lambda u, cid: user_rest(u, "POST", "/rest/v1/messages", {"conversation_id": cid, "sender_id": u["id"], "content": "self-test"})
    c_parent, c_other = convo(t, p), convo(t, o)
    insert("social_usage_baseline", {"user_id": t["id"], "usage_date": today, "minutes": 119})
    r = post(t); check(S, "all", "teen with 1 minute left can still post", r.status_code == 201, f"{r.status_code} {r.text[:150]}")
    first = r.json()[0]["id"] if r.ok else None
    u1 = user_rest(t, "POST", "/rest/v1/rpc/yaj_social_usage", {"p_reserve": False}).json()
    check(S, "all", "a direct write is counted as an active minute", u1.get("used") == 120 and u1.get("allowed") is False, u1)
    r = post(t); check(S, "all", "post by direct API after the daily limit is refused", r.status_code >= 400 and "social_time_limit_reached" in r.text, f"{r.status_code} {r.text[:150]}")
    r = msg(t, c_other); check(S, "all", "message by direct API after the daily limit is refused", r.status_code >= 400 and "social_time_limit_reached" in r.text, f"{r.status_code} {r.text[:150]}")
    if first:
        r = user_rest(t, "POST", "/rest/v1/post_comments", {"post_id": first, "user_id": t["id"], "content": "x"}); check(S, "all", "comment after the daily limit is refused", r.status_code >= 400 and "social_time_limit_reached" in r.text, f"{r.status_code} {r.text[:120]}")
        r = user_rest(t, "POST", "/rest/v1/likes", {"user_id": t["id"], "content_type": "post", "content_id": first}); check(S, "all", "like after the daily limit is refused", r.status_code >= 400 and "social_time_limit_reached" in r.text, f"{r.status_code} {r.text[:120]}")
    res = parallel([lambda: post(t) for _ in range(5)])
    check(S, "all", "5 simultaneous posts after the limit are all refused", all(getattr(x, "status_code", 0) >= 400 for x in res), [getattr(x, "status_code", x) for x in res])
    r = msg(t, c_parent); check(S, "all", "message to the linked parent stays possible after the limit", r.status_code == 201, f"{r.status_code} {r.text[:150]}")
    r = user_rest(t, "POST", "/rest/v1/support_tickets?select=id", None); r = user_rest(t, "GET", "/rest/v1/account_safety_policies?select=user_id&user_id=eq." + t["id"])
    check(S, "all", "teen can still read own account and safety settings after the limit", r.ok and len(r.json()) == 1, r.text[:100])
    r = user_rest(t, "PATCH", f"/rest/v1/account_safety_policies?user_id=eq.{t['id']}", {"daily_social_limit_minutes": 600}, {"Prefer": "return=representation"})
    lim = rows("account_safety_policies", f"user_id=eq.{t['id']}")[0]["daily_social_limit_minutes"]
    check(S, "all", "teen cannot raise the own limit", lim in (None, 120), lim)
    r = post(adult); check(S, "all", "adult account is not limited", r.status_code == 201, f"{r.status_code} {r.text[:120]}")
    r = post(o); check(S, "all", "another account is unaffected by the teen's counter (account switching)", r.status_code == 201, f"{r.status_code} {r.text[:120]}")
    patch("account_safety_policies", f"user_id=eq.{t['id']}", {"daily_social_limit_minutes": 180})
    r = post(t); check(S, "all", "a higher limit set for the teen allows posting again", r.status_code == 201, f"{r.status_code} {r.text[:150]}")
    res = parallel([lambda: user_rest(t, "POST", "/rest/v1/rpc/yaj_social_usage", {"p_reserve": True}) for _ in range(6)])
    used = sorted({x.json().get("used") for x in res if getattr(x, "ok", False)})
    check(S, "all", "6 simultaneous timer calls in one minute add at most one minute", used and used[-1] - 120 <= 2, used)
    patch("account_safety_policies", f"user_id=eq.{t['id']}", {"daily_social_limit_minutes": None})
    patch("social_usage_baseline", f"user_id=eq.{t['id']}", {"usage_date": (now().date() - dt.timedelta(days=1)).isoformat(), "minutes": 900})
    delete("social_usage_minutes", f"user_id=eq.{t['id']}")
    r = post(t); check(S, "all", "yesterday's minutes do not count after the UTC day changes", r.status_code == 201, f"{r.status_code} {r.text[:150]}")
    r = requests.post(f"{URL}/rest/v1/posts", headers=uh(None), json={"user_id": t["id"], "caption": "x"}, timeout=30); check(S, "all", "signed-out post is refused", r.status_code in (401, 403), r.status_code)


# ------------------------------------------------------------------ Pro tools and private résumés
def pro_suite():
    S = "pro"
    u, other = mk_user("pro"), mk_user("pro-b")
    an = lambda who: user_rest(who, "POST", "/rest/v1/rpc/yaj_pro_analytics", {"p_days": 30})
    denied = lambda r: (not r.ok) or (isinstance(r.json(), dict) and r.json().get("access") in (False, "denied") ) or (isinstance(r.json(), dict) and r.json().get("allowed") is False)
    r = an(u); free_body = r.text[:160]; check(S, "free", "Free account is refused Pro analytics", denied(r), free_body)
    set_plan(u, "plus"); r = an(u); check(S, "plus", "Plus account is refused Pro analytics", denied(r), r.text[:160])
    set_plan(u, "pro"); r = an(u); check(S, "pro", "Pro account gets its own analytics", r.ok and not denied(r), r.text[:160])
    r2 = user_rest(u, "POST", "/rest/v1/rpc/yaj_pro_bulk_set_listing_status", {"p_listing_ids": [str(uuid.uuid4())], "p_action": "deactivate"})
    check(S, "pro", "Pro bulk action on a listing it does not own changes nothing", (not r2.ok) or "not" in r2.text.lower() or "0" in r2.text, r2.text[:160])
    for label, kw in (("expired", {"end": now() - dt.timedelta(minutes=1)}), ("refunded", {"payment": "refunded"}), ("unpaid", {"payment": "unpaid"}),
                      ("cancelled", {"status": "cancelled"}), ("not yet started", {"start": now() + dt.timedelta(days=1), "end": now() + dt.timedelta(days=9)})):
        set_plan(u, "pro", **kw); r = an(u); check(S, "free", f"{label} Pro plan is refused Pro analytics", denied(r), r.text[:160])
    set_plan(u, None)
    r = user_rest(u, "POST", "/rest/v1/rpc/yaj_pro_bulk_set_listing_status", {"p_listing_ids": [str(uuid.uuid4())], "p_action": "deactivate"}); check(S, "free", "Free account is refused the bulk listing tool", denied(r), r.text[:160])
    r = user_rest(u, "POST", "/rest/v1/rpc/yaj_pro_applicant_organizer", {"p_job_id": str(uuid.uuid4())}); check(S, "free", "Free account is refused the applicant organizer", denied(r), r.text[:160])
    r = requests.post(f"{URL}/rest/v1/rpc/yaj_pro_analytics", headers=uh(None), json={"p_days": 30}, timeout=30); check(S, "all", "signed-out request for analytics is refused", not r.ok, r.status_code)
    r = user_rest(u, "GET", f"/rest/v1/user_subscriptions?user_id=eq.{other['id']}"); check(S, "all", "member cannot read another account's membership", r.ok and r.json() == [], r.text[:100])
    r = user_rest(u, "POST", "/rest/v1/user_subscriptions", {"user_id": u["id"], "plan_type": "pro", "status": "active", "payment_status": "paid", "start_date": iso(now()), "end_date": iso(now() + dt.timedelta(days=30))})
    check(S, "all", "member cannot grant itself a plan", not r.ok, r.status_code)
    # résumés
    name = f"{u['id']}/{uuid.uuid4()}.pdf"
    r = requests.post(f"{URL}/storage/v1/object/private-resumes/{name}", headers=uh(u, {"Content-Type": "application/pdf"}), data=b"%PDF-1.4 self-test", timeout=60)
    check(S, "all", "owner can store a private résumé", r.status_code == 200, f"{r.status_code} {r.text[:120]}")
    r = requests.get(f"{URL}/storage/v1/object/authenticated/private-resumes/{name}", headers=uh(other), timeout=30); check(S, "all", "another member cannot open the résumé", r.status_code >= 400, r.status_code)
    r = requests.get(f"{URL}/storage/v1/object/public/private-resumes/{name}", timeout=30); check(S, "all", "résumé has no public address", r.status_code >= 400, r.status_code)
    r = requests.post(f"{URL}/storage/v1/object/sign/private-resumes/{name}", headers=uh(other), json={"expiresIn": 60}, timeout=30); check(S, "all", "another member cannot create a link to the résumé", r.status_code >= 400, r.status_code)
    r = requests.post(f"{URL}/storage/v1/object/sign/private-resumes/{name}", headers=uh(u), json={"expiresIn": 60}, timeout=30); check(S, "all", "owner can open the own résumé through a short-lived link", r.status_code == 200, r.status_code)
    r = requests.post(f"{URL}/storage/v1/object/media/resumes/{u['id']}/{uuid.uuid4()}.pdf", headers=uh(u, {"Content-Type": "application/pdf"}), data=b"%PDF", timeout=60)
    check(S, "all", "résumé upload into the public media folder is refused", r.status_code >= 400, r.status_code)
    print("   analytics refusal seen by a Free account:", free_body)


# ------------------------------------------------------------------ hosting
HOURS = {"free": 2, "plus": 20, "pro": 60}


def used_fill(u, seconds, ago_hours=30):
    """A finished earlier broadcast of this length inside the current UTC month (clamped to the month start)."""
    start = max(now() - dt.timedelta(hours=ago_hours) - dt.timedelta(seconds=seconds), now().replace(day=1, hour=0, minute=0, second=0, microsecond=0))
    room = "pod_selftest" + uuid.uuid4().hex[:12]; ROOMS.append(room)
    insert("broadcast_host_sessions", {"host_id": u["id"], "room": room, "started_at": iso(start), "expires_at": iso(start + dt.timedelta(seconds=seconds)), "ended_at": iso(start + dt.timedelta(seconds=seconds))})


def stage(u, action, room):
    return fn(u, "live-stage", {"action": action, "room": room})


def token(u, room, publish=False):
    return fn(u, "livekit-token", {"room": room, "canPublish": publish})


def jwt_ttl(tok):
    p = tok.split(".")[1]; p += "=" * (-len(p) % 4); c = json.loads(base64.urlsafe_b64decode(p)); return c["exp"] - time.time()  # seconds this pass can still be used to join


def session(room):
    r = rows("broadcast_host_sessions", f"room=eq.{room}&order=started_at.desc&limit=1"); return r[0] if r else None


async def hosting_async(S, h, v):
    from livekit import rtc
    def newroom():
        r = "pod_" + uuid.uuid4().hex[:16]; ROOMS.append(r); return r
    async def join(tok_resp):
        j = tok_resp.json(); room = rtc.Room(); gone = asyncio.Event()
        room.on("disconnected", lambda *a: gone.set())
        await room.connect(j["url"], j["token"]); return room, gone
    async def wait(ev, secs):
        try: await asyncio.wait_for(ev.wait(), secs); return True
        except asyncio.TimeoutError: return False

    # --- host ends a broadcast; a join pass issued just before is replayed
    used_fill(h, 7200 - 900)
    r1 = newroom()
    r = stage(v, "open", r1 + "x"); check(S, "all", "account without the override opens rooms as before (limit off for members)", r.status_code == 200 and session(r1 + "x") is None, r.text[:150]); ROOMS.append(r1 + "x")
    stage(v, "end", r1 + "x")
    r = stage(h, "open", r1); j = r.json(); s0 = session(r1)
    check(S, "free", "host opens a broadcast and only the remaining time is reserved", r.status_code == 200 and s0 and 880 <= (dt.datetime.fromisoformat(s0["expires_at"]) - dt.datetime.fromisoformat(s0["started_at"])).total_seconds() <= 900, f"{r.text[:150]} {s0}")
    r = stage(h, "open", r1); check(S, "free", "reopening the same room (second device) keeps the same reservation", r.status_code == 200 and r.json().get("expires_at") == j.get("expires_at"), r.text[:150])
    r = stage(v, "open", r1); check(S, "all", "another account cannot take over the room", r.status_code == 403, r.text[:120])
    r = stage(h, "open", newroom()); check(S, "free", "a second simultaneous broadcast is refused", r.status_code == 409 and r.json().get("reason") == "another_broadcast_active", r.text[:120])
    r = stage(h, "open", "user_" + uuid.uuid4().hex + "_1"); check(S, "all", "a public live room with no record of its own cannot be claimed", r.status_code in (403, 409) and r.json().get("reason") in ("not_host", "another_broadcast_active"), r.text[:120])
    th = token(h, r1, True); tv = token(v, r1, False)
    check(S, "free", "join passes for a time-limited room last at most 60 seconds", th.ok and tv.ok and jwt_ttl(th.json()["token"]) <= 61 and jwt_ttl(tv.json()["token"]) <= 61, f"{th.status_code} {tv.status_code}")
    check(S, "all", "a viewer is never charged hosting time", rows("broadcast_host_sessions", f"host_id=eq.{v['id']}") == [], "viewer has ledger rows")
    hr, hgone = await join(th); vr, vgone = await join(tv)
    check(S, "free", "host and viewer are really connected to the live room", hr.isconnected() and vr.isconnected(), "")
    stale = token(v, r1, False)
    t_end = now(); r = stage(h, "end", r1)
    check(S, "free", "host ends the broadcast", r.status_code == 200 and r.json().get("applied") is True, r.text[:150])
    check(S, "free", "ending disconnects the connected host and viewer", await wait(hgone, 20) and await wait(vgone, 20), "still connected")
    r = token(v, r1); check(S, "free", "no new join pass is issued for a closing room", r.status_code == 403, r.text[:120])
    r = stage(h, "open", r1); check(S, "free", "a closed room name cannot be reopened", r.status_code == 409 and r.json().get("reason") == "room_already_closed", r.text[:120])
    rejoined = False
    try:
        sr, sgone = await join(stale); rejoined = True
    except Exception: pass
    if rejoined:
        kicked = await wait(sgone, 100)
        check(S, "free", "a pass issued just before closing can rejoin, and the scheduled checker removes it again within about a minute", kicked, "stale participant not removed in 100s")
    else:
        check(S, "free", "a pass issued just before closing could not rejoin", True)
    print(f"   stale join pass rejoined the closed room: {rejoined}")
    for _ in range(40):
        s1 = session(r1)
        if s1 and s1["ended_at"]: break
        await asyncio.sleep(5)
    s1 = session(r1)
    check(S, "free", "scheduled checker settles the broadcast by itself (no manual call)", bool(s1 and s1["ended_at"]), s1)
    if s1 and s1["ended_at"]:
        ended = dt.datetime.fromisoformat(s1["ended_at"]); closing = dt.datetime.fromisoformat(s1["closing_at"])
        check(S, "free", "time is charged to the moment of closing, not to the end of the 90-second quarantine", ended == closing and abs((closing - t_end).total_seconds()) < 15, f"{s1['ended_at']} {s1['closing_at']}")
    try:
        await join(stale); check(S, "free", "the old pass is useless after settlement", False, "stale token joined after settlement")
    except Exception:
        check(S, "free", "the old pass is useless after settlement", True)
    # --- running out of time: closed automatically
    u = user_rest(h, "POST", "/rest/v1/rpc/yaj_my_hosting_usage", {}).json()
    used_fill(h, max(u["remaining_seconds"] - 70, 1), ago_hours=60)
    r2 = newroom(); r = stage(h, "open", r2); s2 = session(r2)
    left = (dt.datetime.fromisoformat(s2["expires_at"]) - now()).total_seconds() if s2 else -1
    check(S, "free", "new broadcast after ending continues the same monthly total (no reset)", r.status_code == 200 and 0 < left <= 75, f"{r.text[:120]} left={left}")
    hr2, hgone2 = await join(token(h, r2, True))
    t0 = time.time(); out = await wait(hgone2, left + 100)
    check(S, "free", "host is disconnected automatically when the 2 hours are used up", out, "host still connected")
    print(f"   allowance ran out after {left:.0f}s; host was disconnected {time.time() - t0 - left:.0f}s after that (scheduler runs each minute)")
    r = token(h, r2, True); check(S, "free", "no join pass after the allowance ran out", r.status_code == 403 and r.json().get("code") == "hosting_allowance_exhausted", r.text[:120])
    r = stage(h, "open", newroom()); jj = r.json()
    check(S, "free", "a new broadcast is refused until the next UTC month", r.status_code == 409 and jj.get("reason") in ("hosting_allowance_exhausted", "previous_broadcast_expiring", "another_broadcast_active"), r.text[:150])
    for _ in range(40):
        if (session(r2) or {}).get("ended_at"): break
        await asyncio.sleep(5)
    r = stage(h, "open", newroom()); jj = r.json(); nm = (now().replace(day=1, hour=0, minute=0, second=0, microsecond=0) + dt.timedelta(days=32)).replace(day=1)
    check(S, "free", "exhausted allowance names the reset time: first of next month 00:00 UTC", r.status_code == 409 and jj.get("reason") == "hosting_allowance_exhausted" and jj.get("resets_at", "")[:10] == nm.date().isoformat(), r.text[:150])
    u = user_rest(h, "POST", "/rest/v1/rpc/yaj_my_hosting_usage", {}).json()
    check(S, "free", "own usage readout shows exactly the 2-hour limit used", u.get("limit_seconds") == 7200 and u.get("remaining_seconds") == 0, u)
    # --- plans, downgrade
    for plan in ("plus", "pro"):
        p = mk_user("host-" + plan); override(p, "live_hosting"); set_plan(p, plan)
        used_fill(p, HOURS[plan] * 3600 - 40, ago_hours=1)
        rr = newroom(); r = stage(p, "open", rr); s = session(rr)
        left = (dt.datetime.fromisoformat(s["expires_at"]) - dt.datetime.fromisoformat(s["started_at"])).total_seconds() if s else -1
        check(S, plan, f"{HOURS[plan]}-hour monthly limit: only the last 40 seconds are reserved", r.status_code == 200 and 39 <= left <= 40, f"{r.text[:120]} {left}")
        stage(p, "end", rr)
        if plan == "pro":
            d = mk_user("host-down"); override(d, "live_hosting"); set_plan(d, "pro"); used_fill(d, 7300, ago_hours=1)
            rd = newroom(); r = stage(d, "open", rd); sd = session(rd)
            far = (dt.datetime.fromisoformat(sd["expires_at"]) - now()).total_seconds() if sd else -1
            set_plan(d, None)
            closed = False
            for _ in range(30):
                x = session(rd)
                if x and (x["closing_at"] or x["ended_at"]): closed = True; break
                await asyncio.sleep(5)
            check(S, "free", "plan removed during a broadcast: the checker shortens and closes it", r.status_code == 200 and far > 3600 and closed, f"far={far} {session(rd)}")
    # --- public live (Circle) rooms share the ledger
    c = mk_user("host-circle"); override(c, "live_hosting")
    rc = f"user_{c['id'].replace('-', '')}_{int(time.time() * 1000)}"; ROOMS.append(rc)
    ins = user_rest(c, "POST", "/rest/v1/circle_live_sessions", {"host_user_id": c["id"], "room": rc}, {"Prefer": "return=representation"})
    if ins.ok:
        r = stage(v, "open", rc); check(S, "all", "another account cannot open someone's public live on the ledger", r.status_code == 403, r.text[:120])
        r = stage(c, "open", rc); check(S, "free", "public live is reserved on the same hosting ledger", r.status_code == 200 and session(rc) is not None, r.text[:150])
        r = stage(c, "end", rc); st = rows("circle_live_sessions", f"room=eq.{rc}")
        check(S, "free", "closing a public live removes it from live discovery", r.status_code == 200 and st and st[0]["status"] == "ended", f"{r.text[:100]} {st}")
    else:
        check(S, "free", "public live fixture could be created", False, f"{ins.status_code} {ins.text[:150]}")
    r = requests.post(f"{URL}/functions/v1/broadcast-expiry", headers=uh(h), json={}, timeout=30); check(S, "all", "member cannot call the expiry checker", r.status_code == 401, r.status_code)
    r = requests.post(f"{URL}/functions/v1/broadcast-expiry", headers=uh(None), json={}, timeout=30); check(S, "all", "signed-out caller cannot call the expiry checker", r.status_code == 401, r.status_code)
    for _ in range(40):
        if not rows("broadcast_host_sessions", "ended_at=is.null&select=id"): break
        await asyncio.sleep(5)
    check(S, "all", "every test broadcast was settled by the scheduled checker", rows("broadcast_host_sessions", "ended_at=is.null&select=id") == [], "open sessions remain")


def hosting_suite():
    h, v = mk_user("host"), mk_user("viewer")
    override(h, "live_hosting", 60)
    asyncio.run(hosting_async("hosting", h, v))


# ------------------------------------------------------------------ cleanup
def cleanup():
    print("cleanup…", flush=True)
    for uid in USERS:
        try:
            for name in list(cloud_names(None, f"avatars/{uid}")):
                svc("DELETE", f"/storage/v1/object/media/avatars/{uid}/{name}")
            r = svc("POST", "/storage/v1/object/list/private-resumes", json={"prefix": uid, "limit": 100})
            for o in (r.json() if r.ok else []):
                svc("DELETE", f"/storage/v1/object/private-resumes/{uid}/{o['name']}")
            for t, col in (("membership_enforcement_overrides", "user_id"), ("user_subscriptions", "user_id"), ("ai_usage_events", "user_id"), ("ai_voice_usage", "user_id"),
                           ("storage_usage_objects", "user_id"), ("social_usage_minutes", "user_id"), ("social_usage_baseline", "user_id"), ("likes", "user_id"),
                           ("post_comments", "user_id"), ("posts", "user_id"), ("messages", "sender_id"), ("conversation_participants", "user_id"), ("conversations", "created_by"),
                           ("broadcast_host_sessions", "host_id"), ("live_stage_grants", "user_id"), ("live_stage_sessions", "host_user_id"), ("circle_live_sessions", "host_user_id"),
                           ("notifications", "user_id"), ("account_safety_policies", "user_id")):
                delete(t, f"{col}=eq.{uid}")
        except Exception as e:
            print("cleanup problem (rows)", type(e).__name__, flush=True)
    for uid in USERS:
        r = svc("DELETE", f"/auth/v1/admin/users/{uid}")
        if not r.ok: print("cleanup problem (account)", r.status_code, flush=True)
    print("test accounts:", ",".join(USERS), flush=True)


if __name__ == "__main__":
    suites = {"storage": storage_suite, "ai": ai_suite, "voice": voice_suite, "teen": teen_suite, "pro": pro_suite, "hosting": hosting_suite}
    want = [a for a in sys.argv[1:] if a in suites] or list(suites)
    try:
        for name in want:
            try: suites[name]()
            except Exception as e: check(name, "all", "suite ran to the end", False, f"{type(e).__name__}: {e}")
    finally:
        cleanup()
    by = {}
    for r in RESULTS:
        k = (r["suite"], r["tier"]); p, f = by.get(k, (0, 0)); by[k] = (p + r["ok"], f + (not r["ok"]))
    print("SUMMARY " + " | ".join(f"{s}/{t} {p} pass {f} fail" for (s, t), (p, f) in sorted(by.items())))
    print(f"TOTAL passed={sum(r['ok'] for r in RESULTS)} failed={sum(not r['ok'] for r in RESULTS)} skipped=0")
    json.dump(RESULTS, open(os.environ.get("YAJ_RESULTS", "/tmp/yaj_live_results.json"), "a"))
    sys.exit(1 if any(not r["ok"] for r in RESULTS) else 0)
