-- Read-only post-deployment assertions, with no fixture writes.
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.follows f WHERE NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=f.follower_id) OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=f.following_id)) THEN RAISE EXCEPTION 'orphan follow'; END IF;
 IF EXISTS (SELECT 1 FROM public.conversation_participants p WHERE NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p.user_id)) THEN RAISE EXCEPTION 'orphan participant'; END IF;
 IF EXISTS (SELECT 1 FROM public.profiles p WHERE NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p.user_id)) THEN RAISE EXCEPTION 'orphan profile'; END IF;
 IF (SELECT count(*) FROM pg_constraint WHERE conname IN ('follows_follower_auth_cleanup_fk','follows_following_auth_cleanup_fk','conversation_participants_auth_cleanup_fk','profiles_auth_cleanup_fk') AND contype='f' AND convalidated AND confdeltype='c' AND confrelid='auth.users'::regclass AND connamespace='public'::regnamespace) <> 4 THEN RAISE EXCEPTION 'cleanup foreign keys not validated'; END IF;
END $$;
