-- Remove only identity and membership rows whose auth account no longer exists.
-- Preserve messages, applications, financial records, and other history.
-- Foreign keys prevent stale references from returning, including concurrent writes.
ALTER TABLE public.follows ADD CONSTRAINT follows_follower_auth_cleanup_fk FOREIGN KEY (follower_id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.follows ADD CONSTRAINT follows_following_auth_cleanup_fk FOREIGN KEY (following_id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.conversation_participants ADD CONSTRAINT conversation_participants_auth_cleanup_fk FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_auth_cleanup_fk FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;
DELETE FROM public.follows f WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=f.follower_id) OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=f.following_id);
DELETE FROM public.conversation_participants p WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=p.user_id);
DELETE FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=p.user_id);
ALTER TABLE public.follows VALIDATE CONSTRAINT follows_follower_auth_cleanup_fk;
ALTER TABLE public.follows VALIDATE CONSTRAINT follows_following_auth_cleanup_fk;
ALTER TABLE public.conversation_participants VALIDATE CONSTRAINT conversation_participants_auth_cleanup_fk;
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_auth_cleanup_fk;
