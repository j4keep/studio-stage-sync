-- Remove old Local Help listings left behind by earlier account deletion flows.
-- Only identities that no longer exist in auth.users are affected.
-- New account deletion also explicitly deletes pro_profiles before auth removal.
DELETE FROM public.pro_profiles AS p
WHERE NOT EXISTS (
  SELECT 1 FROM auth.users AS a WHERE a.id = p.user_id
);
