# Feed video captions
On demand, signed-in, every plan; never charged to the voice allowance. `yaj-video-captions` returns timed lines for a feed video in the viewer's language and stores them per post, file and language in the service-only `feed_video_captions` table (0031).

- Text: `openai/gpt-transcribe`. Timing: `google/gemini-3.8-flash` listening to the same file. Lines are kept only when their times lie inside the real video (length read from the MP4/MOV header) and they carry the heard text; otherwise nothing is stored. No timestamps are derived from text length. The gateway has no transcription model with timestamps (`whisper-1` is not offered, `verbose_json` is refused).
- Same language as the speech: the original lines are returned, no translation request. Other languages: one translation per language, stored.
- Sources: only `storage/v1/object/public/media/posts/<post author id>/<file>.mp4|mov|m4v` on this project (see `media.ts`); everything else is refused before any fetch. No storage credential is used.
- Limits: 14 MB, 10 minutes, six generations per account and hour, one generation at a time per post and language.
- Screens: CC button on the feed video (phones and the full-screen viewer) and in the desktop post player (`DesktopPostVideoPlayer`). `DesktopReelViewer` also has the button but no screen uses that component.
- Tests: `supabase/functions/yaj-video-captions/media_test.ts`, `src/components/feed/video-captions.test.ts`, and the real `captions` suite in `supabase/tests/live_endpoint_checks.py` (needs the three small fixture videos described there).
