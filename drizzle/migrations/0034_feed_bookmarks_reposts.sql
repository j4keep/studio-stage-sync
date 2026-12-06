-- Saved posts are private, account scoped and deleted when their source disappears.
CREATE TABLE public.feed_bookmarks (
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,post_id)
);
ALTER TABLE public.feed_bookmarks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feed_bookmarks FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON public.feed_bookmarks TO authenticated;
CREATE POLICY feed_bookmarks_read ON public.feed_bookmarks FOR SELECT TO authenticated USING(user_id=(select auth.uid()));
CREATE POLICY feed_bookmarks_add ON public.feed_bookmarks FOR INSERT TO authenticated WITH CHECK(user_id=(select auth.uid()) AND EXISTS(SELECT 1 FROM public.posts WHERE id=post_id));
CREATE POLICY feed_bookmarks_remove ON public.feed_bookmarks FOR DELETE TO authenticated USING(user_id=(select auth.uid()));
-- Reposts are reference-backed rows, never independent media uploads. Cascading source removal avoids ghost copies.
ALTER TABLE public.posts ADD COLUMN repost_of uuid REFERENCES public.posts(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX feed_one_repost_per_account ON public.posts(user_id,repost_of) WHERE repost_of IS NOT NULL;
CREATE INDEX feed_repost_source ON public.posts(repost_of);
CREATE FUNCTION public.yaj_repost_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE src public.posts%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.repost_of IS DISTINCT FROM NEW.repost_of THEN RAISE EXCEPTION 'repost_reference_immutable'; END IF;
  IF NEW.repost_of IS NOT NULL AND (NEW.caption IS DISTINCT FROM OLD.caption OR NEW.media_url IS DISTINCT FROM OLD.media_url OR NEW.media_type IS DISTINCT FROM OLD.media_type OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN RAISE EXCEPTION 'repost_content_immutable'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.repost_of IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO src FROM public.posts WHERE id=NEW.repost_of;
 IF NOT FOUND OR src.repost_of IS NOT NULL OR src.user_id=NEW.user_id THEN RAISE EXCEPTION 'repost_source_invalid'; END IF;
 -- Only the original source is authoritative, not any client-supplied text or file.
 NEW.caption:=NULL; NEW.media_url:=NULL; NEW.media_type:=src.media_type;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.yaj_repost_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER yaj_repost_guard BEFORE INSERT OR UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.yaj_repost_guard();
CREATE FUNCTION public.yaj_repost(p_post uuid) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); source_id uuid; owner_id uuid; kind text; result_id uuid;
BEGIN
 IF u IS NULL THEN RAISE EXCEPTION 'sign_in_required'; END IF;
 SELECT COALESCE(repost_of,id) INTO source_id FROM public.posts WHERE id=p_post;
 SELECT user_id,media_type INTO owner_id,kind FROM public.posts WHERE id=source_id AND repost_of IS NULL;
 IF NOT FOUND OR owner_id=u THEN RAISE EXCEPTION 'repost_source_invalid'; END IF;
 INSERT INTO public.posts(user_id,repost_of,media_type) VALUES(u,source_id,kind)
 ON CONFLICT(user_id,repost_of) WHERE repost_of IS NOT NULL DO NOTHING RETURNING id INTO result_id;
 IF result_id IS NULL THEN SELECT id INTO result_id FROM public.posts WHERE user_id=u AND repost_of=source_id; END IF;
 RETURN result_id;
END $$;
REVOKE ALL ON FUNCTION public.yaj_repost(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.yaj_repost(uuid) TO authenticated;
