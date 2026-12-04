-- Display accepted gigs as unavailable cards on Local Help until both parties
-- complete the job. Completed and cancelled gigs must not remain on the board.
-- Mutations still require the existing owner/worker RLS update policies.
DROP POLICY IF EXISTS "gig_listings public read open" ON public.gig_listings;
CREATE POLICY "gig_listings public read open"
  ON public.gig_listings FOR SELECT
  USING (
    status IN ('open', 'assigned', 'in_progress')
    OR auth.uid() = poster_id
    OR auth.uid() = assigned_to
  );
