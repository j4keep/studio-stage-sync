# Membership release verification — billing blocked
Every advertised benefit must pass authenticated end-to-end tests before billing is enabled. A passing build, a UI card, or a database migration alone is not evidence of a functioning paid feature.
Use isolated test accounts and non-production payment fixtures; never assign real paying status to existing users. Record commit, deployment, test date, account tier, expected/actual results, and evidence. All rows below remain OPEN until evidence is recorded.

| Benefit | Required acceptance evidence |
|---|---|
| Social feed, My Circle, messaging | Free/Plus/Pro can post, read, message; ownership, privacy and blocking honored |
| Standard games and radio | All tiers can play all eight launch games and listen; audience cannot control station playlist |
| Marketplace, Local Help, Opportunities | All tiers can browse and use basic flows; ownership restrictions remain |
| Basic AI and storage | Free quota boundaries and reset; byte accounting across all upload routes |
| Safety and parental controls | All tiers retain access; minors cannot modify parent-only settings |
| Expanded AI chat, voice, documents | Plus/Pro get defined allowances; actual audio duration and document classification verified, including alternate endpoints |
| Image generation and storage | Exact quota limits, simultaneous requests, actual stored bytes, existing files and deletion reconciliation |
| Expanded AI job estimates | Verify differentiated estimator functionality and outputs with fixtures; do not promise professional accuracy |
| Station creation and live hosting | Station capacity, concurrent creation, authoritative duration accounting and termination, audience/guest grants, audio-only calls |
| Higher allowances | Pro receives exactly documented amounts; display reset times and usage; enforce all paths |
| Business/creator analytics | Accurate own-account metrics; Free/Plus denied premium endpoints; no cross-account access |
| Enhanced storefront/employer tools | Specify incremental tools, enforce in server and UI, test ownership and transactions |
| Advanced deals/pro estimator | Specify incremental tools, validate server enforcement and calculation accuracy |

## Cross-cutting release tests
- Free cannot access paid capabilities via UI, deep links, direct API, local storage changes or tampered requests.
- Plus cannot access Pro-only benefits; Pro inherits Plus and Free.
- Verify renewal, expiration, refunds, cancellation at period end, downgrade, account switching, multiple devices, offline/failure states and retry behavior.
- Verify all supported payment providers using test transactions only, including signed webhook validation, replay/idempotency and restoration.
- Reconcile R2 and Supabase object inventory, existing files, signed PUT actual size and deletion; secure private document downloads.
- Resolve published podcast upload regression with tested compatible frontend; do not publish unrelated changes without review.
- No live payment activation while any advertised item remains OPEN. Remove unsupported promises from cards before launch or implement and verify them.

## Scope decisions
- All eight active games remain free. No paid game exclusivity.
- Dedicated tax assistance and unverified ad-free browsing are not launch subscription promises. Existing Local Help accountant, tax preparation and credit repair categories are unchanged.

## Request-quota rollout
- The four audited request features now default to server enforcement in source; deploy compatible edge functions after verifying the quota tables and RPC. Explicit AI_QUOTA_ENFORCE_FEATURES configuration overrides the default; "off" is emergency rollback only. No live setting was changed by this code commit.
- Limits are 10/75/200 chat per UTC day, 3/30/100 images and job AI per UTC month, 5/50/150 documents per UTC month (Free/Plus/Pro). Document requests also consume chat quota. Requests admitted before provider failures count; no new billing or subscription records are created.
- Voice measurement, storage reconciliation, station capacity activation and live duration remain separate rollout gates. Do not infer their enforcement from the request-quota change.

## Station capacity rollout
- Migration 0020_membership_station_capacity_rollout turns on the existing race-safe station count trigger after checking the expected limits. Free/Plus/Pro allow 0/1/3 new total stations. Existing over-limit stations are grandfathered for editing/listening; new creation and transfers cannot exceed capacity. No station or audio is deleted by the migration.
- The updated creation sheet requests own-account capacity before uploading a cover; a concurrent refusal cleans up that newly uploaded cover on a best-effort basis. Deploy the migration and compatible UI together. Verify two simultaneous requests, Free refusal, Plus/Pro boundaries, downgrade, and grandfathered station editing. Live broadcast duration is not covered.

## Voice rollout
- Default voice enforcement enabled in source, with explicit off override. Deploy compatible client before activating updated voice endpoints. Compressed recording/file input is decoded to mono PCM WAV client-side; unsupported codecs remain a device-specific test requirement. Post rewriting now sends signed-in session instead of anonymous key. All cloud speech (including wellness coaching) shares the voice allowance; ordinary peer-to-peer calls do not use it. Provider output, remaining allowance behavior, signed-in iOS/Android recording and playback still require end-to-end validation.

## Storage accounting rollout
- Existing Supabase object sizes are counted directly by owner, across buckets, and included in R2 reservation decisions. No file is moved or deleted. The membership screen shows voice seconds, recorded storage and station count from own-account RPCs only. Storage inventory is explicitly partial until R2 listing/reconciliation and direct Supabase upload admission are verified. Keep storage enforcement off until both paths and signed PUT settlement are tested.

## Broadcast hosting rollout
- Migration 0022_broadcast_hosting_budget adds server-owned session ledger with per-host transaction lock, same-room reconnect idempotence, one active reservation per host, UTC monthly cutoff and rollback-only tests. Time is reserved from stage opening through confirmed end; it is not exact media transport time. Sessions crossing UTC month end stop and may start again in the new period.
- Deploy live-stage, livekit-token and broadcast-expiry together. Configure a trusted scheduler to POST broadcast-expiry every minute with the server-only service credential, verify invocation and retries, then enable LIVE_HOST_ALLOWANCE_ENFORCE=on. Do not enable before verifying scheduler and all actual room naming/host paths. Token expiry alone cannot disconnect an existing participant. Worker physically deletes LiveKit rooms; cutoff has scheduler latency. No scheduler is installed by this commit. Verify concurrent expiry/end and reconnect, host disconnect, month boundary, downgrade, guest permissions and actual media cutoff. Circle/general lives are not covered by this radio/podcast rollout. Existing legacy rooms require inventory before activation.

## R2 inventory verification
- Service-only r2-inventory endpoint lists actual object sizes and candidate ownership using existing path classifier, podcast host lookup and existing ledger; read-only and paginated, no automatic assignments or deletes. Run every page in a controlled maintenance window, review unknown/shared/deleted owners and ledger conflicts, then reconcile confirmed objects in an auditable transaction. Never assume unknown objects are free space. Inventory coverage remains false; do not activate storage enforcement before reconciliation and direct storage upload admission testing.

## Atomic broadcast admission and closing
- 0024 adds an atomic budgeted open RPC, validates Circle/public room host against the existing session row, disallows reuse of a closed budgeted room name, and marks closing before media deletion. The shared connection hook now honors failed admission; Circle hosts use the same ledger. New join tokens are limited to 60 seconds in budgeted rooms, and the worker repeats deletion after a 90-second quarantine before releasing the ledger. This mitigates stale-token rejoin; it does not instantly revoke already issued tokens. Old tokens minted before rollout may last four hours: require a drained rollout, scheduler and real LiveKit reconnect test. Circle discovery rows can still be created before media admission; Circle guest approval remains client-side. Legacy podcast first-opener ownership remains a separate issue. Keep hosting enforcement off pending deployment, scheduler and tests. Radio station creation switch was restored to off on live DB with owner approval; no station deleted.

## Combined upload admission (0025)
- Adds staged cloud metadata trigger (switch OFF), shared per-account lock, combined quota checks, conservative retention of pending R2 holds and enforced unique-key reservations. Does not delete user objects. Cloud storage provider transaction semantics, upload rollback, owner/size metadata availability, direct upload concurrency, replacement behavior, and safe settlement/release of expired signed URLs must be validated before switching either provider on. Existing unattributed R2 objects remain unresolved; do not guess ownership. Old pending-hold expiry and same-key re-reservation tests require updated expectations. No storage activation in this commit.

## Final backend phase (0024–0030, December 6 2026)
- Applied in order: 0024 atomic broadcast admission, 0025 combined storage admission (both as committed), 0026 corrections with explicit definitions (ledger holds, direct Cloud upload check, closing-time settlement, plan-change shortening, teen write guard, per-account test overrides), 0027 scheduler wake-on-open, 0028 shrinking replacement, 0029 self-test script store, 0030 grant clean-up.
- Switches after this phase: station count OFF (owner's decision, both stations intact), storage OFF, AI requests OFF, voice OFF, hosting hours OFF, stage permissions OFF, teen daily social limit ON (backend refuses posts, comments, reactions and messages past the limit; messages to a linked parent stay allowed).
- Schedules: `yaj-broadcast-expiry` (every minute, asleep unless a time-limited broadcast is open) and `yaj-storage-reconcile` (hourly). Both call service-only functions with the managed scheduler credential.
- Real signed-in checks use temporary accounts with expiring per-account overrides (`supabase/tests/live_endpoint_checks.py`); rollback suites are `supabase/tests/*.sql`.
- Direct Cloud uploads refused for space reach the caller as a generic storage error (HTTP 500, database code P0001): screens need a friendly message and a pre-check before storage limits are turned on.
- Hosting: a join pass lasts at most 60 seconds in a time-limited room, the checker runs each minute, a closed room is deleted again on every run during a 90-second quarantine. A pass issued just before closing can therefore rejoin for up to about one minute before it is removed. YAJ TV lives and Meet stages are not on the hosting ledger; podcast rooms are owned by the first signed-in opener of an unused name.
- Still required before turning limits on for members: publish the compatible screens, then (hosting) set `LIVE_HOST_ALLOWANCE_ENFORCE=on` only after every open room has drained; (storage) decide what happens to accounts already over the Free limit and to files without a provable owner; (voice) real iPhone/Android recording checks. Billing stays disabled.
- Earlier notes in this file that say the station switch is on, that no scheduler exists, or that Circle lives are outside the hosting ledger are superseded by this section.

## Completion phase (0031–0033, December 6 2026)
- 0031 feed video captions (as committed), 0032 note + budget lookup index, 0033 teen reading gate, podcast room owner records, Meet stage on the hosting ledger, per-account station-limit override, YAJ TV live retired.
- Captions: `openai/whisper-1` is not offered by the gateway and no transcription model returns timestamps (`verbose_json` is refused). Text comes from `openai/gpt-transcribe`; timing from `google/gemini-3.8-flash` listening to the same public file; lines are stored only when they fall inside the real video length (read from the file's movie header) and carry at least 80% of the heard text. Measured timing error on a known clip: up to about 0.5 s. A silent file stops after the first model (no timing call, no lines). Limit 14 MB (the timing model refuses about 15 MB and more through the gateway) and 10 minutes; MP4/MOV only; only `media/posts/<author id>/<file>` on this project's storage. Six generations per account and hour; refusals that can never change are remembered.
- Storage: direct uploads still arrive as a wrapped `P0001`; `src/lib/storage-quota.ts` asks the account's own usage readout once and shows one clear notice, never retries or changes route. R2 answers carry `storage_allowance_exceeded` and the same text.
- Hosting: podcast rooms need a row in `podcast_room_owners` (written when an episode is created or a session is scheduled; `live-stage` action `register`). Meet stages (`meet_stage_<host id>`) reserve on the same ledger and may reopen only after settlement. `livekit-token` refuses `yajtv_` rooms (410) and new YAJ TV sessions cannot be inserted.
- Stale passes: the live provider has no pass revocation and honours a 60-second pass for about one more minute; settlement therefore waits 150 seconds. While a broadcast is open or closing the checker repeats every 5 seconds inside each one-minute run, so a late rejoin is removed within seconds (measured 2.8 s) and the cut-off at the end of the allowance is within seconds (measured 0 s). It costs nothing while no time-limited broadcast is open.
- Teen limit: signed-in reads of feed posts, comments and Circle content need the server timer to have counted a minute within the last few minutes and time left; own content, settings, support and messages are not gated. Signed-out reading and public media files are not covered.
- Real checks added to `supabase/tests/live_endpoint_checks.py`: `captions`, `stations`, `buddy`, `teenread`, `storagefull`, and more hosting checks (ownership, radio and Meet with connected clients, YAJ TV refusal).
