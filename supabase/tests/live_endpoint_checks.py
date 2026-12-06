"""Real signed-in endpoint checks for plan limits (storage, hosting, AI, voice, teen social limit, Pro tools, résumés).

Runs against the live backend with TEMPORARY accounts only: each account is created for the run, gets an expiring
per-account enforcement override (membership_enforcement_overrides) and, where a paid plan is needed, a temporary
membership row; everything is removed again in cleanup(). No existing member, switch or secret is touched.
Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_PUBLISHABLE_KEY in the environment (never printed).
Usage: python3 live_endpoint_checks.py [storage] [ai] [voice] [teen] [pro] [hosting] [captions]   (default: all)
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
    def newroom(owner=None):
        r = "pod_" + uuid.uuid4().hex[:16]; ROOMS.append(r)
        if owner: assert stage(owner, "register", r).ok, "register room"
        return r
    async def join(tok_resp):
        j = tok_resp.json(); room = rtc.Room(); gone = asyncio.Event()
        room.on("disconnected", lambda *a: gone.set())
        await room.connect(j["url"], j["token"]); return room, gone
    async def wait(ev, secs):
        try: await asyncio.wait_for(ev.wait(), secs); return True
        except asyncio.TimeoutError: return False

    # --- host ends a broadcast; a join pass issued just before is replayed
    used_fill(h, 7200 - 900)
    r1 = newroom(h)
    r = stage(v, "open", r1 + "x"); check(S, "all", "account without the override opens rooms as before (limit off for members)", r.status_code == 200 and session(r1 + "x") is None, r.text[:150]); ROOMS.append(r1 + "x")
    stage(v, "end", r1 + "x")
    r = stage(h, "open", r1); j = r.json(); s0 = session(r1)
    check(S, "free", "host opens a broadcast and only the remaining time is reserved", r.status_code == 200 and s0 and 880 <= (dt.datetime.fromisoformat(s0["expires_at"]) - dt.datetime.fromisoformat(s0["started_at"])).total_seconds() <= 900, f"{r.text[:150]} {s0}")
    r = stage(h, "open", r1); check(S, "free", "reopening the same room (second device) keeps the same reservation", r.status_code == 200 and r.json().get("expires_at") == j.get("expires_at"), r.text[:150])
    r = stage(v, "open", r1); check(S, "all", "another account cannot take over the room", r.status_code == 403, r.text[:120])
    r = stage(h, "open", newroom(h)); check(S, "free", "a second simultaneous broadcast is refused", r.status_code == 409 and r.json().get("reason") == "another_broadcast_active", r.text[:120])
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
        t0 = time.time(); kicked = await wait(sgone, 100); took = time.time() - t0
        check(S, "free", "a pass issued just before closing can still rejoin at the provider, and is removed again within 15 seconds", kicked and took <= 15, f"removed={kicked} after {took:.0f}s")
        print(f"   stale join pass stayed connected for {took:.1f}s")
        try:
            sr2, sgone2 = await join(stale); t0 = time.time(); k2 = await wait(sgone2, 60)
            check(S, "free", "a second rejoin with the same old pass is removed again", k2 and time.time() - t0 <= 15, f"{k2} {time.time() - t0:.0f}s")
        except Exception:
            check(S, "free", "a second rejoin with the same old pass is refused", True)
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
        check(S, "free", "time is charged to the moment of closing, not to the end of the quarantine", ended == closing and abs((closing - t_end).total_seconds()) < 15, f"{s1['ended_at']} {s1['closing_at']}")
    try:
        await join(stale); check(S, "free", "the old pass is useless after settlement", False, "stale token joined after settlement")
    except Exception:
        check(S, "free", "the old pass is useless after settlement", True)
    # --- running out of time: closed automatically
    u = user_rest(h, "POST", "/rest/v1/rpc/yaj_my_hosting_usage", {}).json()
    used_fill(h, max(u["remaining_seconds"] - 70, 1), ago_hours=60)
    r2 = newroom(h); r = stage(h, "open", r2); s2 = session(r2)
    left = (dt.datetime.fromisoformat(s2["expires_at"]) - now()).total_seconds() if s2 else -1
    check(S, "free", "new broadcast after ending continues the same monthly total (no reset)", r.status_code == 200 and 0 < left <= 75, f"{r.text[:120]} left={left}")
    hr2, hgone2 = await join(token(h, r2, True))
    t0 = time.time(); out = await wait(hgone2, left + 100)
    check(S, "free", "host is disconnected automatically when the 2 hours are used up", out, "host still connected")
    late = time.time() - t0 - left
    print(f"   allowance ran out after {left:.0f}s; host was disconnected {late:.1f}s after that")
    check(S, "free", "the cut-off comes within 15 seconds of the allowance running out", out and late <= 15, f"{late:.1f}s")
    r = token(h, r2, True); check(S, "free", "no join pass after the allowance ran out", r.status_code == 403 and r.json().get("code") == "hosting_allowance_exhausted", r.text[:120])
    r = stage(h, "open", newroom(h)); jj = r.json()
    check(S, "free", "a new broadcast is refused until the next UTC month", r.status_code == 409 and jj.get("reason") in ("hosting_allowance_exhausted", "previous_broadcast_expiring", "another_broadcast_active"), r.text[:150])
    for _ in range(40):
        if (session(r2) or {}).get("ended_at"): break
        await asyncio.sleep(5)
    r = stage(h, "open", newroom(h)); jj = r.json(); nm = (now().replace(day=1, hour=0, minute=0, second=0, microsecond=0) + dt.timedelta(days=32)).replace(day=1)
    check(S, "free", "exhausted allowance names the reset time: first of next month 00:00 UTC", r.status_code == 409 and jj.get("reason") == "hosting_allowance_exhausted" and jj.get("resets_at", "")[:10] == nm.date().isoformat(), r.text[:150])
    u = user_rest(h, "POST", "/rest/v1/rpc/yaj_my_hosting_usage", {}).json()
    check(S, "free", "own usage readout shows exactly the 2-hour limit used", u.get("limit_seconds") == 7200 and u.get("remaining_seconds") == 0, u)
    # --- plans, downgrade
    for plan in ("plus", "pro"):
        p = mk_user("host-" + plan); override(p, "live_hosting"); set_plan(p, plan)
        used_fill(p, HOURS[plan] * 3600 - 40, ago_hours=1)
        rr = newroom(p); r = stage(p, "open", rr); s = session(rr)
        left = (dt.datetime.fromisoformat(s["expires_at"]) - dt.datetime.fromisoformat(s["started_at"])).total_seconds() if s else -1
        check(S, plan, f"{HOURS[plan]}-hour monthly limit: only the last 40 seconds are reserved", r.status_code == 200 and 39 <= left <= 40, f"{r.text[:120]} {left}")
        stage(p, "end", rr)
        if plan == "pro":
            d = mk_user("host-down"); override(d, "live_hosting"); set_plan(d, "pro"); used_fill(d, 7300, ago_hours=1)
            rd = newroom(d); r = stage(d, "open", rd); sd = session(rd)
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
    # --- podcast room ownership comes from the server record, not from who opens first
    o = mk_user("host-owner"); override(o, "live_hosting")
    pr = "pod_" + uuid.uuid4().hex[:16]; ROOMS.append(pr)
    r = stage(o, "open", pr); check(S, "all", "a podcast room with no owner record cannot be opened on the ledger", r.status_code in (404, 409) and r.json().get("reason") == "room_not_found", r.text[:120])
    r = stage(o, "register", pr); check(S, "all", "the creator registers the room", r.status_code == 200, r.text[:120])
    r = stage(v, "register", pr); check(S, "all", "another account cannot register the same room", r.status_code == 403, r.text[:120])
    r = stage(v, "open", pr); check(S, "all", "another account cannot open a registered room first (limit off for that account)", r.status_code == 403, r.text[:120])
    r = stage(o, "register", "radio-" + str(uuid.uuid4()) + "-" + str(uuid.uuid4())); check(S, "all", "only podcast rooms can be registered", r.status_code == 400, r.text[:120])
    er = "pod_" + uuid.uuid4().hex[:16]; ROOMS.append(er)
    ins = user_rest(o, "POST", "/rest/v1/podcast_episodes", {"host_user_id": o["id"], "title": "selftest", "livekit_room": er, "status": "scheduled"})
    if ins.ok:
        r = stage(v, "open", er); check(S, "all", "a room created with an episode belongs to the episode's host only", r.status_code == 403, r.text[:120])
        r = stage(o, "open", er); check(S, "free", "the episode's host opens it on the ledger", r.status_code == 200 and session(er) is not None, r.text[:150])
        stage(o, "end", er)
    else:
        check(S, "all", "episode fixture could be created", False, f"{ins.status_code} {ins.text[:150]}")
    # --- radio room with real clients
    rh = mk_user("host-radio"); override(rh, "live_hosting")
    st = user_rest(rh, "POST", "/rest/v1/radio_stations", {"owner_user_id": rh["id"], "name": "selftest station", "is_public": True}, {"Prefer": "return=representation"})
    if st.ok:
        sid = st.json()[0]["id"]; rroom = f"radio-{sid}-{uuid.uuid4()}"; ROOMS.append(rroom)
        r = stage(v, "open", rroom); check(S, "all", "another account cannot open a station's live room", r.status_code == 403, r.text[:120])
        r = stage(rh, "open", rroom); check(S, "free", "station owner opens a radio room on the ledger", r.status_code == 200 and session(rroom) is not None, r.text[:150])
        a, b = token(rh, rroom, True), token(v, rroom, True)
        check(S, "free", "radio: owner gets a host pass, a listener gets a pass", a.ok and a.json().get("role") == "host" and b.ok, f"{a.text[:100]} {b.text[:100]}")
        ar, agone = await join(a); br, bgone = await join(b)
        check(S, "free", "radio: host and listener are really connected", ar.isconnected() and br.isconnected(), "")
        r = stage(rh, "end", rroom)
        check(S, "free", "radio: ending disconnects both", r.status_code == 200 and await wait(agone, 20) and await wait(bgone, 20), r.text[:100])
        check(S, "all", "radio: the listener was never charged", rows("broadcast_host_sessions", f"host_id=eq.{v['id']}") == [], "ledger rows")
        delete("radio_stations", f"id=eq.{sid}")
    else:
        check(S, "free", "radio station fixture could be created", False, f"{st.status_code} {st.text[:150]}")
    # --- Meet stage on the shared ledger
    m = mk_user("host-meet"); override(m, "live_hosting"); mroom = f"meet_stage_{m['id']}"; ROOMS.append(mroom)
    r = stage(v, "open", mroom); check(S, "all", "another account cannot open someone's Meet stage", r.status_code == 403, r.text[:120])
    r = stage(m, "open", mroom); sm = session(mroom)
    check(S, "free", "Meet stage is reserved on the same hosting ledger", r.status_code == 200 and sm is not None and sm["host_id"] == m["id"], r.text[:150])
    a = token(m, mroom, True); b = token(v, mroom, False)
    check(S, "free", "Meet stage passes are short while it is time-limited", a.ok and b.ok and jwt_ttl(a.json()["token"]) <= 61, f"{a.status_code} {b.status_code}")
    ar, agone = await join(a)
    r = stage(m, "end", mroom); check(S, "free", "ending the Meet stage disconnects the host", r.status_code == 200 and await wait(agone, 20), r.text[:100])
    r = token(v, mroom); check(S, "free", "no pass for a Meet stage that is closing", r.status_code == 403, r.text[:120])
    r = stage(m, "open", mroom); check(S, "free", "the stage cannot reopen while old passes could still exist", r.status_code == 409, r.text[:120])
    for _ in range(40):
        if (session(mroom) or {}).get("ended_at"): break
        await asyncio.sleep(5)
    r = stage(m, "open", mroom); check(S, "free", "after settlement the same host can open the Meet stage again, on the same monthly total", r.status_code == 200, r.text[:150])
    stage(m, "end", mroom)
    r = stage(v, "open", f"meet_stage_{v['id']}"); check(S, "all", "Meet stage of an account without the limit opens as before, nothing recorded", r.status_code == 200 and session(f"meet_stage_{v['id']}") is None, r.text[:120])
    r = token(v, f"meet_stage_{v['id']}", True); check(S, "all", "Meet stage without the limit still gets a normal pass", r.ok and jwt_ttl(r.json()["token"]) > 600, r.text[:100])
    # --- YAJ TV live is retired
    yr = f"yajtv_{v['id'].replace('-', '')}_{int(time.time())}"
    r = user_rest(v, "POST", "/rest/v1/yajtv_live_sessions", {"host_user_id": v["id"], "room": yr})
    check(S, "all", "a YAJ TV live can no longer be started", r.status_code in (401, 403), f"{r.status_code} {r.text[:100]}")
    r = token(v, yr, True); check(S, "all", "YAJ TV rooms get no join pass", r.status_code == 410 and r.json().get("code") == "feature_retired", r.text[:120])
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



# ------------------------------------------------------------------ feed video captions
def captions_suite():
    """Needs YAJ_CAPTION_FIXTURES: a folder with speech.mp4 (English lines starting at 1.0s, 6.0s and 11.5s), silent.mp4, noise.mp4."""
    S = "captions"; fx = os.environ.get("YAJ_CAPTION_FIXTURES", "/tmp/cap")
    a, b, c = mk_user("cap-author"), mk_user("cap-viewer"), mk_user("cap-limit")
    def put(u, name, data, owner=None):
        r = requests.post(f"{URL}/storage/v1/object/media/posts/{(owner or u)['id']}/{name}", headers=uh(u, {"Content-Type": "video/mp4"}), data=data, timeout=120)
        return r, f"{URL}/storage/v1/object/public/media/posts/{(owner or u)['id']}/{name}"
    def post(u, url, kind="video"):
        r = user_rest(u, "POST", "/rest/v1/posts", {"user_id": u["id"], "media_url": url, "media_type": kind, "caption": "selftest"}, {"Prefer": "return=representation"})
        assert r.ok, r.text[:200]; return r.json()[0]["id"]
    def cap(u, pid, lang, wait=True):
        for _ in range(30):
            r = fn(u, "yaj-video-captions", {"post_id": pid, "language": lang})
            if r.status_code != 202 or not wait: return r
            time.sleep(4)
        return r
    used = lambda u: len(rows("ai_usage_events", f"user_id=eq.{u['id']}&feature=eq.feed-video-captions&select=id"))
    cached = lambda pid: {x["language"]: x["state"] for x in rows("feed_video_captions", f"post_id=eq.{pid}&select=language,state,media_hash")}
    speech = open(f"{fx}/speech.mp4", "rb").read()
    r, speech_url = put(a, "speech.mp4", speech); assert r.ok, r.text[:200]
    r, silent_url = put(a, "silent.mp4", open(f"{fx}/silent.mp4", "rb").read()); assert r.ok
    pid = post(a, speech_url)
    # --- sign-in and input
    r = requests.post(f"{URL}/functions/v1/yaj-video-captions", headers={"apikey": PUB}, json={"post_id": pid, "language": "es"}, timeout=30)
    check(S, "all", "signed-out caller is refused", r.status_code == 401, r.status_code)
    r = fn(None, "yaj-video-captions", {"post_id": pid, "language": "es"}); check(S, "all", "public key alone is refused", r.status_code == 401, r.status_code)
    for bad in ("../etc", "es; drop", "", "english", 5):
        r = fn(b, "yaj-video-captions", {"post_id": pid, "language": bad})
        if r.status_code != 400: break
    check(S, "all", "invalid languages are refused before any work", r.status_code == 400, f"{bad} {r.status_code}")
    r = fn(b, "yaj-video-captions", {"post_id": str(uuid.uuid4()), "language": "es"}); check(S, "all", "unknown post is refused", r.status_code == 404, r.status_code)
    img = post(a, speech_url, "image"); r = fn(b, "yaj-video-captions", {"post_id": img, "language": "es"}); check(S, "all", "a post that is not a video is refused", r.status_code == 404, r.status_code)
    check(S, "all", "refusals cost nothing", used(b) == 0 and cached(pid) == {}, f"{used(b)} {cached(pid)}")
    # --- real English speech -> Spanish, timed
    t0 = time.time(); r = cap(b, pid, "es"); j = r.json() if r.ok else {}
    cues = j.get("cues") or []
    check(S, "free", "English video returns Spanish captions", r.status_code == 200 and j.get("translated") is True and j.get("source_language", "").startswith("en") and len(cues) >= 3, r.text[:300])
    starts = [x["start"] for x in cues]
    near = lambda t: any(abs(s - t) <= 1.0 for s in starts)
    check(S, "free", "caption times match when each line is really spoken (1.0s, 6.0s, 11.5s, within 1s)", near(1.0) and near(6.0) and near(11.5) and all(x["end"] <= 17 for x in cues), starts)
    text = " ".join(x["text"] for x in cues).lower()
    check(S, "free", "caption text is Spanish", any(w in text for w in ("guitarra", "gracias", "bienvenid", "hola")) and "welcome" not in text, text[:200])
    print(f"   first generation took {time.time() - t0:.1f}s; starts={starts}")
    check(S, "free", "one generation each for the speech and the translation is counted", used(b) == 2, used(b))
    check(S, "all", "captions do not touch the voice allowance", rows("ai_voice_usage", f"user_id=eq.{b['id']}&select=id") == [], "voice rows")
    # --- cache
    t0 = time.time(); r = cap(a, pid, "es", wait=False); dtm = time.time() - t0
    check(S, "free", "another member gets the stored captions without a new AI request", r.status_code == 200 and r.json().get("cues") == cues and used(a) == 0 and used(b) == 2, f"{r.status_code} {used(a)} {dtm:.1f}s")
    r = cap(b, pid, "en", wait=False); j2 = r.json() if r.ok else {}
    en = " ".join(x["text"] for x in j2.get("cues") or []).lower()
    check(S, "free", "same language returns the original lines with the same timing and no translation request", r.status_code == 200 and j2.get("translated") is False and [x["start"] for x in j2["cues"]] == starts and "guitar" in en and used(b) == 2 and "en" not in cached(pid), f"{r.text[:200]} {cached(pid)}")
    before = used(a) + used(b)
    rs = parallel([lambda: cap(a, pid, "fr"), lambda: cap(b, pid, "fr")])
    okfr = all(getattr(x, "status_code", 0) == 200 for x in rs) and rs[0].json().get("cues") == rs[1].json().get("cues")
    check(S, "free", "two members asking at once cause a single generation", okfr and used(a) + used(b) == before + 1, f"{[getattr(x, 'status_code', x) for x in rs]} {used(a) + used(b) - before}")
    # --- silent video
    sp = post(a, silent_url); r = cap(b, sp, "es"); n = used(b)
    check(S, "free", "silent video: no speech, no invented lines", r.status_code == 200 and r.json().get("cues") == [], r.text[:200])
    r = cap(b, sp, "fr", wait=False); check(S, "free", "silent video is remembered (no repeat request)", r.status_code == 200 and r.json().get("cues") == [] and used(b) == n, f"{r.status_code} {used(b)} {n}")
    # --- the post's video is replaced
    patch("posts", f"id=eq.{pid}", {"media_url": silent_url})
    r = cap(b, pid, "es", wait=False); check(S, "free", "after the video is replaced, old captions are not shown", r.status_code == 200 and r.json().get("cues") == [], r.text[:200])
    # --- editable URL cannot point elsewhere
    r0, other_url = put(b, "other.mp4", speech)
    bads = [other_url, f"{URL}/functions/v1/r2-download?key={a['id']}/x.mp4", f"{URL}/functions/v1/r2-download?key=legal/{b['id']}/x.pdf", "https://example.com/v.mp4",
            f"{URL}/storage/v1/object/public/media/resumes/{a['id']}/x.mp4", speech_url + "?x=1", f"{URL}/storage/v1/object/public/media/posts/{a['id']}/../{b['id']}/other.mp4",
            f"{URL}/storage/v1/object/public/private-resumes/posts/{a['id']}/x.mp4"]
    n0 = used(b); res = []
    for bad in bads:
        patch("posts", f"id=eq.{pid}", {"media_url": bad}); r = cap(b, pid, "es", wait=False); res.append((r.status_code, (r.json() or {}).get("code")))
    check(S, "all", "a post URL pointing at another account's file, R2, a private bucket or another site is refused untouched", all(x == (422, "unsupported_source") for x in res) and used(b) == n0, res)
    r1, _ = put(b, "sneak.mp4", speech, owner=a)
    check(S, "all", "a member cannot place a file in another member's post folder", not r1.ok, r1.status_code)
    # --- bounds
    r, junk_url = put(a, "junk.mp4", os.urandom(4096)); jp = post(a, junk_url)
    r = cap(b, jp, "es", wait=False); check(S, "all", "a file that is not a readable video gets a clear refusal", r.status_code == 422 and r.json().get("code") == "unsupported_format", r.text[:200])
    r, big_url = put(a, "big.mp4", os.urandom(14_500_000)); bp = post(a, big_url)
    d = mk_user("cap-big"); r = cap(d, bp, "es", wait=False); n1 = used(d)
    check(S, "all", "a video over 14 MB gets a clear friendly refusal", r.status_code == 413 and r.json().get("code") == "too_large" and "too large" in r.json().get("error", ""), r.text[:200])
    r = cap(a, bp, "fr", wait=False); check(S, "all", "the refusal is remembered: no second download or charge", r.status_code == 413 and used(a) <= 1 and used(d) == n1 == 1, f"{r.status_code} {used(a)} {n1}")
    # --- hourly budget
    insert("ai_usage_events", [{"user_id": c["id"], "feature": "feed-video-captions"} for _ in range(6)])
    patch("posts", f"id=eq.{pid}", {"media_url": speech_url})
    r = cap(c, pid, "de", wait=False); check(S, "all", "hourly generation budget refuses new work with a clear message", r.status_code == 429 and r.json().get("code") == "caption_limit" and "de" not in cached(pid), r.text[:200])
    r = cap(c, pid, "es", wait=False); check(S, "all", "a member over the budget can still read stored captions", r.status_code == 200 and len(r.json().get("cues") or []) >= 3, r.text[:120])
    for u in (a, b):
        for name in ("speech.mp4", "silent.mp4", "junk.mp4", "big.mp4", "other.mp4", "sneak.mp4"):
            svc("DELETE", f"/storage/v1/object/media/posts/{u['id']}/{name}")
    for u in (a, b, c): delete("posts", f"user_id=eq.{u['id']}")
    check(S, "all", "stored captions are removed with their post", rows("feed_video_captions", f"post_id=in.({pid},{sp},{jp},{bp})&select=post_id") == [], "rows remain")


# ------------------------------------------------------------------ station limit (per-account override, real inserts)
def stations_suite():
    S = "stations"
    mk = lambda u, n: user_rest(u, "POST", "/rest/v1/radio_stations", {"owner_user_id": u["id"], "name": f"selftest {n}"}, {"Prefer": "return=representation"})
    g = mk_user("st-grand"); r = mk(g, "old")
    check(S, "free", "limit off for members: a Free account creates a station as before", r.status_code == 201, f"{r.status_code} {r.text[:150]}")
    old = r.json()[0]["id"] if r.ok else None
    override(g, "radio_station_count")
    r = mk(g, "new"); check(S, "free", "Free limit is 0: a new station is refused with the limit named", r.status_code >= 400 and "radio_station_limit_reached" in r.text, f"{r.status_code} {r.text[:200]}")
    left = rows("radio_stations", f"owner_user_id=eq.{g['id']}&select=id")
    check(S, "free", "the station that existed before the limit is kept", [x["id"] for x in left] == [old], left)
    r = user_rest(g, "PATCH", f"/rest/v1/radio_stations?id=eq.{old}", {"name": "selftest renamed"}, {"Prefer": "return=representation"})
    check(S, "free", "the existing station can still be edited", r.ok and r.json() and r.json()[0]["name"] == "selftest renamed", f"{r.status_code} {r.text[:120]}")
    cap = user_rest(g, "POST", "/rest/v1/rpc/yaj_my_station_capacity", {}).json()
    check(S, "free", "own readout shows the Free limit and that no place is left", cap.get("max_stations") == 0 and cap.get("allowed") is False and cap.get("used_stations") == 1, cap)
    for plan, lim in (("plus", 1), ("pro", 3)):
        u = mk_user("st-" + plan); override(u, "radio_station_count"); set_plan(u, plan)
        codes = [mk(u, i).status_code for i in range(lim)]
        check(S, plan, f"{plan.capitalize()} creates exactly {lim} station(s)", codes == [201] * lim, codes)
        r = mk(u, "over"); check(S, plan, f"station {lim + 1} is refused", r.status_code >= 400 and "radio_station_limit_reached" in r.text, f"{r.status_code} {r.text[:150]}")
        if plan == "pro":
            res = parallel([lambda: mk(u, "race") for _ in range(4)])
            n = len(rows("radio_stations", f"owner_user_id=eq.{u['id']}&select=id"))
            check(S, plan, "simultaneous attempts cannot pass the limit", n == 3, n)
            set_plan(u, None)
            n2 = len(rows("radio_stations", f"owner_user_id=eq.{u['id']}&select=id"))
            r = mk(u, "after"); check(S, "free", "after the plan ends, stations are kept and no new one is allowed", n2 == 3 and r.status_code >= 400, f"{n2} {r.status_code}")
    c = mk_user("st-ctl"); codes = [mk(c, i).status_code for i in range(2)]
    check(S, "all", "an account without the test override is not limited (switch stays off)", codes == [201, 201], codes)
    r = requests.post(f"{URL}/rest/v1/membership_enforcement_overrides", headers=uh(c), json={"user_id": c["id"], "feature": "radio_station_count", "expires_at": iso(now())}, timeout=30)
    check(S, "all", "a member cannot give themselves or remove an override", r.status_code in (401, 403, 404), r.status_code)
    sw = rows("membership_enforcement", "feature=eq.radio_station_count")
    check(S, "all", "the station switch for members is still off", sw and sw[0]["enforced"] is False, sw)
    for u in USERS: delete("radio_stations", f"owner_user_id=eq.{u}&name=like.selftest*")


# ------------------------------------------------------------------ YAJ Buddy: audio in chat and image generation
def buddy_suite():
    S = "buddy"
    u = mk_user("buddy"); override(u, "ai_voice")
    def say(seconds, fmt="wav"):
        part = {"type": "input_audio", "input_audio": {"data": base64.b64encode(wav(seconds)).decode(), "format": fmt}}
        return fn(u, "ask-yaj", {"messages": [{"role": "user", "content": [{"type": "text", "text": "Reply with the single word ok."}, part]}]})
    used = lambda: sum((x["actual_seconds"] if x["actual_seconds"] is not None else x["reserved_seconds"]) for x in rows("ai_voice_usage", f"user_id=eq.{u['id']}"))
    for plan, lim in (("free", 300), ("plus", 3600), ("pro", 10800)):
        set_plan(u, None if plan == "free" else plan); delete("ai_voice_usage", f"user_id=eq.{u['id']}")
        left = lim - 2
        while left > 0:
            n = min(left, 1800); left -= n
            insert("ai_voice_usage", {"user_id": u["id"], "source": "transcribe", "reserved_seconds": n, "actual_seconds": n, "settled_at": iso(now())})
        r = say(3); j = r.json() if "json" in r.headers.get("content-type", "") else {}
        check(S, plan, "chat audio: a 3-second clip with 2 seconds left is refused before any AI call", r.status_code == 429 and j.get("limit") == lim and j.get("requested") == 3 and used() == lim - 2, r.text[:200])
    set_plan(u, None); delete("ai_voice_usage", f"user_id=eq.{u['id']}")
    insert("ai_voice_usage", {"user_id": u["id"], "source": "transcribe", "reserved_seconds": 294, "actual_seconds": 294, "settled_at": iso(now())})
    r = say(3, "mp3"); check(S, "free", "chat audio that cannot be measured is refused and costs nothing", r.status_code == 415 and used() == 294, f"{r.status_code} {used()}")
    r = say(4); ok = r.status_code == 200; r.close()
    check(S, "free", "chat audio within the allowance is answered", ok, f"{r.status_code}")
    time.sleep(1.5)
    check(S, "free", "the measured 4 seconds are counted once", used() == 298, used())
    kinds = {x["source"] for x in rows("ai_voice_usage", f"user_id=eq.{u['id']}&order=created_at.desc&limit=1")}
    check(S, "free", "the charge is recorded as chat audio", kinds == {"chat-audio"}, kinds)
    r = say(3); check(S, "free", "the next clip that does not fit is refused", r.status_code == 429 and used() == 298, f"{r.status_code} {used()}")
    c = mk_user("buddy-ctl")
    insert("ai_voice_usage", {"user_id": c["id"], "source": "transcribe", "reserved_seconds": 300, "actual_seconds": 300, "settled_at": iso(now())})
    part = {"type": "input_audio", "input_audio": {"data": base64.b64encode(os.urandom(64)).decode(), "format": "mp3"}}
    r = fn(c, "ask-yaj", {"messages": [{"role": "user", "content": [part]}]}); code = r.status_code; r.close()
    check(S, "all", "an account without the test override is not held to the voice limit (limit off for members)", code not in (415, 429), code)
    # image generation: one real image each for Plus and Pro, then the refusal past the limit
    i = mk_user("buddy-img"); override(i, "ai_requests")
    for plan, lim in (("plus", 30), ("pro", 100)):
        set_plan(i, plan); delete("ai_usage_events", f"user_id=eq.{i['id']}")
        fill_ai(i, "yaj-image", lim - 1)
        r = fn(i, "yaj-image", {"prompt": "A small solid blue circle on a white background."}); j = r.json() if "json" in r.headers.get("content-type", "") else {}
        got = any(isinstance(v, str) and (v.startswith("data:image") or v.startswith("http")) and len(v) > 100 for v in j.values()) or any(isinstance(v, list) and v for v in j.values())
        check(S, plan, f"image {lim} of the month is generated for real", r.status_code == 200 and got, f"{r.status_code} {str(j)[:150]}")
        n = len(rows("ai_usage_events", f"user_id=eq.{i['id']}&feature=eq.yaj-image&select=id"))
        check(S, plan, f"the counter shows exactly {lim} used", n == lim, n)
        r = fn(i, "yaj-image", {"prompt": "A small solid blue circle on a white background."}); j = r.json() if "json" in r.headers.get("content-type", "") else {}
        n2 = len(rows("ai_usage_events", f"user_id=eq.{i['id']}&feature=eq.yaj-image&select=id"))
        check(S, plan, f"image {lim + 1} is refused and not counted", r.status_code == 429 and j.get("limit") == lim and n2 == lim, f"{r.status_code} {n2}")


# ------------------------------------------------------------------ teen daily limit when reading
def teenread_suite():
    S = "teenread"
    t, p, adult = mk_user("tr-teen"), mk_user("tr-parent"), mk_user("tr-adult")
    dob = (now() - dt.timedelta(days=365 * 15)).date().isoformat()
    for u, band in ((t, "teen"), (adult, "adult"), (p, "adult")):
        delete("account_safety_policies", f"user_id=eq.{u['id']}")
        insert("account_safety_policies", {"user_id": u["id"], "age_band": band, "date_of_birth": dob if band == "teen" else "1990-01-01", "youth_mode": band == "teen",
                                            **({"parent_account_id": p["id"]} if band == "teen" else {})})
    r = user_rest(adult, "POST", "/rest/v1/posts", {"user_id": adult["id"], "caption": "selftest read"}, {"Prefer": "return=representation"}); assert r.ok, r.text[:200]
    pid = r.json()[0]["id"]
    r = user_rest(adult, "POST", "/rest/v1/post_comments", {"post_id": pid, "user_id": adult["id"], "content": "selftest"}); assert r.ok, r.text[:200]
    read = lambda u, table="posts", q=None: (lambda x: len(x.json()) if x.ok else f"{x.status_code} {x.text[:100]}")(user_rest(u, "GET", f"/rest/v1/{table}?{q or 'id=eq.' + pid}&select=id") if u != "anon" else requests.get(f"{URL}/rest/v1/{table}?{q or 'id=eq.' + pid}&select=id", headers={"apikey": PUB}, timeout=30))
    tick = lambda: user_rest(t, "POST", "/rest/v1/rpc/yaj_social_usage", {"p_reserve": True}).json()
    today = now().date().isoformat()
    check(S, "all", "teen whose viewing is not being counted by the server gets no feed posts", read(t) == 0, read(t))
    check(S, "all", "…and no comments", read(t, "post_comments", f"post_id=eq.{pid}") == 0, read(t, "post_comments", f"post_id=eq.{pid}"))
    u1 = tick()
    check(S, "all", "once the server timer counts the visit, the teen can read the feed", u1.get("allowed") is True and read(t) == 1 and read(t, "post_comments", f"post_id=eq.{pid}") == 1, f"{u1} {read(t)}")
    check(S, "all", "viewing time is recorded by the server (1 minute)", u1.get("used") == 1, u1)
    delete("social_usage_minutes", f"user_id=eq.{t['id']}")
    insert("social_usage_minutes", {"user_id": t["id"], "minute_start": iso((now() - dt.timedelta(minutes=5)).replace(second=0, microsecond=0))})
    check(S, "all", "reading stops again when the timer has not run for a few minutes (it cannot be skipped)", read(t) == 0, read(t))
    r = user_rest(t, "POST", "/rest/v1/posts", {"user_id": t["id"], "caption": "selftest own"}, {"Prefer": "return=representation"}); own = r.json()[0]["id"] if r.ok else None
    delete("social_usage_minutes", f"user_id=eq.{t['id']}")
    insert("social_usage_baseline", {"user_id": t["id"], "usage_date": today, "minutes": 120})
    u2 = tick()
    check(S, "all", "with the 120 minutes used up the timer no longer admits the teen", u2.get("allowed") is False and u2.get("used") == 120, u2)
    check(S, "all", "exhausted limit: feed posts and comments are refused to the signed-in teen", read(t) == 0 and read(t, "post_comments", f"post_id=eq.{pid}") == 0, f"{read(t)}")
    check(S, "all", "exhausted limit: the teen still sees their own post", own is not None and read(t, "posts", f"id=eq.{own}") == 1, own)
    check(S, "all", "exhausted limit: account safety settings stay readable", (lambda x: x.ok and len(x.json()) == 1)(user_rest(t, "GET", f"/rest/v1/account_safety_policies?user_id=eq.{t['id']}&select=user_id")), "not readable")
    r = user_rest(t, "POST", "/rest/v1/support_tickets", {"user_id": t["id"], "subject": "selftest", "message": "selftest", "category": "other"})
    check(S, "all", "exhausted limit: a support request can still be sent", r.status_code in (201, 400), f"{r.status_code} {r.text[:150]}")
    check(S, "all", "adult reads the same post normally", read(adult) == 1, read(adult))
    check(S, "all", "parent reads the same post normally", read(p) == 1, read(p))
    check(S, "all", "signed-out visitors still see public posts (known limit: a signed-out teen is not covered)", read("anon") == 1, read("anon"))
    r = user_rest(p, "PATCH", f"/rest/v1/account_safety_policies?user_id=eq.{t['id']}", {"daily_social_limit_minutes": 150}, {"Prefer": "return=representation"})
    check(S, "all", "parent grants 30 more minutes", r.ok and r.json() and r.json()[0]["daily_social_limit_minutes"] == 150, f"{r.status_code} {r.text[:150]}")
    u3 = tick()
    check(S, "all", "after the parent's extension the teen can read again", u3.get("allowed") is True and u3.get("limit") == 150 and read(t) == 1, f"{u3} {read(t)}")
    r = user_rest(t, "PATCH", f"/rest/v1/account_safety_policies?user_id=eq.{t['id']}", {"daily_social_limit_minutes": 900}, {"Prefer": "return=representation"})
    lim = rows("account_safety_policies", f"user_id=eq.{t['id']}&select=daily_social_limit_minutes")[0]["daily_social_limit_minutes"]
    check(S, "all", "the teen cannot extend their own limit", lim == 150, lim)
    delete("support_tickets", f"user_id=eq.{t['id']}")


# ------------------------------------------------------------------ full storage: clear refusal, no bypass, delete and shrink still work
def storagefull_suite():
    S = "storagefull"
    u = mk_user("full"); override(u, "storage_bytes")
    name = f"avatars/{u['id']}/keep.bin"
    r = cloud_put(u, name, 20_000); assert r.ok, r.text[:200]
    prefill(u, 499_990_000 - 20_000)
    r = cloud_put(u, f"avatars/{u['id']}/a.bin", 20_000)
    check(S, "free", "direct upload past the limit is refused by the backend", r.status_code >= 400 and "P0001" in r.text, f"{r.status_code} {r.text[:150]}")
    use = user_rest(u, "POST", "/rest/v1/rpc/yaj_my_extended_usage", {}).json().get("storage", {})
    check(S, "free", "the account's own readout lets the app tell this refusal is the storage limit", use.get("recorded_bytes", 0) + 20_000 > use.get("limit_bytes", 1e18) and use.get("recorded_bytes", 0) <= use.get("limit_bytes", 0), use)
    key = f"{u['id']}/selftest/a.bin"
    for label, r in (("upload through the app's file service", fn(u, "r2-upload", headers={"x-upload-key": key, "x-upload-content-type": "application/octet-stream", "Content-Type": "application/octet-stream"}, data=os.urandom(20_000))),
                     ("upload link request", presign(u, key, 20_000))):
        j = r.json() if "json" in r.headers.get("content-type", "") else {}
        check(S, "free", f"{label}: refused with the storage code and a clear message to free up space", r.status_code == 413 and j.get("code") == "storage_allowance_exceeded" and "Delete files" in j.get("error", "") and "upgrade" not in j.get("error", "").lower(), r.text[:200])
    check(S, "free", "refusals leave nothing behind (no file, no reservation)", ledger(key) is None and "a.bin" not in cloud_names(u, f"avatars/{u['id']}"), f"{ledger(key)}")
    r = cloud_put(u, name, 5_000, upsert=True); check(S, "free", "replacing a file with a smaller one still works when full", r.ok, f"{r.status_code} {r.text[:120]}")
    r = cloud_put(u, name, 60_000, upsert=True); check(S, "free", "replacing it with a larger one is refused", not r.ok, r.status_code)
    r = requests.delete(f"{URL}/storage/v1/object/media/{name}", headers=uh(u), timeout=60); check(S, "free", "deleting still works when full", r.ok and "keep.bin" not in cloud_names(u, f"avatars/{u['id']}"), f"{r.status_code} {r.text[:100]}")
    r = cloud_put(u, f"avatars/{u['id']}/b.bin", 15_000); check(S, "free", "after freeing space the same upload goes through", r.ok, f"{r.status_code} {r.text[:120]}")
    svc("DELETE", f"/storage/v1/object/media/avatars/{u['id']}/b.bin")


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
                           ("notifications", "user_id"), ("account_safety_policies", "user_id"), ("radio_stations", "owner_user_id"), ("podcast_episodes", "host_user_id"), ("podcast_room_owners", "host_user_id"), ("support_tickets", "user_id")):
                delete(t, f"{col}=eq.{uid}")
        except Exception as e:
            print("cleanup problem (rows)", type(e).__name__, flush=True)
    for uid in USERS:
        r = svc("DELETE", f"/auth/v1/admin/users/{uid}")
        if not r.ok: print("cleanup problem (account)", r.status_code, flush=True)
    print("test accounts:", ",".join(USERS), flush=True)


if __name__ == "__main__":
    suites = {"storage": storage_suite, "ai": ai_suite, "voice": voice_suite, "teen": teen_suite, "pro": pro_suite, "hosting": hosting_suite, "captions": captions_suite, "stations": stations_suite, "buddy": buddy_suite, "teenread": teenread_suite, "storagefull": storagefull_suite}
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
