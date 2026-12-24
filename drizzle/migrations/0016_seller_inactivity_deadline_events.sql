CREATE TABLE public.seller_inactivity_reminders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
 last_sign_in_at timestamptz NOT NULL,
 inactive_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 notification_sent_at timestamptz,
 push_sent_at timestamptz,
 email_sent_at timestamptz,
 completed_at timestamptz,
 lease_id uuid,
 lease_until timestamptz,
 UNIQUE(user_id,last_sign_in_at)
);
GRANT ALL ON public.seller_inactivity_reminders TO service_role;
REVOKE ALL ON public.seller_inactivity_reminders FROM anon,authenticated;
ALTER TABLE public.seller_inactivity_reminders ENABLE ROW LEVEL SECURITY;
CREATE INDEX seller_inactivity_pending_idx ON public.seller_inactivity_reminders(id) WHERE completed_at IS NULL;
CREATE FUNCTION public.capture_seller_inactivity_reminders() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO public.seller_inactivity_reminders(user_id,last_sign_in_at,inactive_at)
 SELECT p.user_id,p.last_sign_in_at,p.last_sign_in_at+interval '30 days'
 FROM public.profiles p
 WHERE p.last_sign_in_at <= now()-interval '28 days' AND p.last_sign_in_at > now()-interval '30 days'
 AND public.seller_is_available(p.user_id)
 AND EXISTS(SELECT 1 FROM public.listings l WHERE l.user_id=p.user_id AND l.status='active' AND l.seller_hidden_at IS NULL AND l.admin_removed_at IS NULL)
 ON CONFLICT(user_id,last_sign_in_at) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.capture_seller_inactivity_reminders() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.capture_seller_inactivity_reminders() TO service_role;
CREATE FUNCTION public.claim_seller_inactivity_reminder(p_event uuid,p_lease uuid) RETURNS SETOF public.seller_inactivity_reminders LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 UPDATE public.seller_inactivity_reminders SET lease_id=p_lease,lease_until=now()+interval '5 minutes'
 WHERE id=p_event AND completed_at IS NULL AND (lease_until IS NULL OR lease_until<now()) RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.claim_seller_inactivity_reminder(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_seller_inactivity_reminder(uuid,uuid) TO service_role;