-- Private, service-only caption cache. Read access is checked against the current post on every request.
CREATE TABLE public.feed_video_captions (
 post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
 media_hash text NOT NULL,
 language text NOT NULL,
 state text NOT NULL CHECK(state IN ('working','ready')),
 lease_id uuid NOT NULL DEFAULT gen_random_uuid(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 cues jsonb,
 PRIMARY KEY(post_id,media_hash,language)
);
ALTER TABLE public.feed_video_captions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feed_video_captions FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.feed_video_captions TO service_role;
CREATE FUNCTION public.yaj_claim_video_captions(p_post uuid,p_hash text,p_language text,p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c public.feed_video_captions%ROWTYPE; n integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('caption-user:'||p_user::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('caption:'||p_post::text||':'||p_hash||':'||p_language,0));
 SELECT * INTO c FROM public.feed_video_captions WHERE post_id=p_post AND media_hash=p_hash AND language=p_language;
 IF FOUND AND c.state='ready' THEN RETURN jsonb_build_object('state','ready','cues',c.cues); END IF;
 IF FOUND AND c.updated_at>now()-interval '5 minutes' THEN RETURN jsonb_build_object('state','working'); END IF;
 SELECT count(*) INTO n FROM public.ai_usage_events WHERE user_id=p_user AND feature='feed-video-captions' AND created_at>=now()-interval '1 hour';
 IF n>=6 THEN RETURN jsonb_build_object('state','limited'); END IF;
 INSERT INTO public.ai_usage_events(user_id,feature) VALUES(p_user,'feed-video-captions');
 INSERT INTO public.feed_video_captions(post_id,media_hash,language,state) VALUES(p_post,p_hash,p_language,'working')
 ON CONFLICT(post_id,media_hash,language) DO UPDATE SET state='working',lease_id=gen_random_uuid(),updated_at=now(),cues=NULL
 RETURNING * INTO c;
 RETURN jsonb_build_object('state','claimed','lease_id',c.lease_id);
END $$;
REVOKE ALL ON FUNCTION public.yaj_claim_video_captions(uuid,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_claim_video_captions(uuid,text,text,uuid) TO service_role;
