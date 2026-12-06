-- Supporting indexes for the account-cleanup foreign keys added in 0018, so removing an account
-- does not scan these tables. No data is changed.
CREATE INDEX IF NOT EXISTS follows_follower_id_cleanup_idx ON public.follows (follower_id);
CREATE INDEX IF NOT EXISTS follows_following_id_cleanup_idx ON public.follows (following_id);
CREATE INDEX IF NOT EXISTS conversation_participants_user_id_cleanup_idx ON public.conversation_participants (user_id);
CREATE INDEX IF NOT EXISTS profiles_user_id_cleanup_idx ON public.profiles (user_id);