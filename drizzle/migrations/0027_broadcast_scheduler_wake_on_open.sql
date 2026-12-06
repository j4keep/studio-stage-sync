-- Wake-on-open for the managed "yaj-broadcast-expiry" schedule: active only while a budgeted broadcast is open.
CREATE TABLE public.yaj_scheduler_jobs(name text PRIMARY KEY, job_id bigint NOT NULL);
GRANT ALL ON public.yaj_scheduler_jobs TO service_role;
ALTER TABLE public.yaj_scheduler_jobs ENABLE ROW LEVEL SECURITY;
INSERT INTO public.yaj_scheduler_jobs(name,job_id) VALUES('yaj-broadcast-expiry',5);

CREATE FUNCTION public.yaj_broadcast_scheduler_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j bigint; want boolean;
BEGIN
 want:=EXISTS(SELECT 1 FROM public.broadcast_host_sessions x WHERE x.ended_at IS NULL);
 SELECT s.job_id INTO j FROM public.yaj_scheduler_jobs s WHERE s.name='yaj-broadcast-expiry';
 IF NOT FOUND THEN RETURN NULL; END IF;
 BEGIN
  PERFORM cron.alter_job(j,active:=want);
 EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'broadcast scheduler sync failed: %',SQLERRM;
 END;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.yaj_broadcast_scheduler_sync() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER yaj_broadcast_scheduler_sync AFTER INSERT OR UPDATE OR DELETE ON public.broadcast_host_sessions
FOR EACH STATEMENT EXECUTE FUNCTION public.yaj_broadcast_scheduler_sync();