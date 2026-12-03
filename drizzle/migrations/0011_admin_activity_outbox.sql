CREATE TABLE public.admin_activity (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL CHECK(kind IN ('signup','contact','support','dispute')), source_id uuid NOT NULL, event_key text NOT NULL UNIQUE, title text NOT NULL, message text NOT NULL, path text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), wake_token uuid NOT NULL DEFAULT gen_random_uuid(), lease_id uuid, lease_until timestamptz, push_sent_at timestamptz, email_sent_at timestamptz, completed_at timestamptz, attempts integer NOT NULL DEFAULT 0, last_error text
);
GRANT SELECT(id,kind,source_id,title,message,path,created_at) ON public.admin_activity TO authenticated;
GRANT ALL ON public.admin_activity TO service_role;
ALTER TABLE public.admin_activity ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_activity_read ON public.admin_activity FOR SELECT TO authenticated USING(public.has_role(auth.uid(),'admin'));
CREATE INDEX admin_activity_recent ON public.admin_activity(created_at DESC);
CREATE INDEX admin_activity_pending ON public.admin_activity(created_at) WHERE completed_at IS NULL;

CREATE FUNCTION public.dispatch_admin_alerts() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e record;
BEGIN
 FOR e IN SELECT id,wake_token FROM public.admin_activity WHERE completed_at IS NULL AND (lease_until IS NULL OR lease_until < now()) ORDER BY created_at LIMIT 25 LOOP
  PERFORM net.http_post(url := 'https://teaicrimlqdayqpmxasc.supabase.co/functions/v1/process-admin-alerts', headers := jsonb_build_object('Content-Type','application/json'), body := jsonb_build_object('eventId',e.id,'wakeToken',e.wake_token));
 END LOOP;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Admin delivery wake failed';
END;
$$;
REVOKE ALL ON FUNCTION public.dispatch_admin_alerts() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_admin_alerts() TO service_role;
CREATE FUNCTION public.claim_admin_alert(p_event uuid,p_token uuid,p_lease uuid) RETURNS SETOF public.admin_activity LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 UPDATE public.admin_activity SET lease_id=p_lease,lease_until=now()+interval '5 minutes',attempts=attempts+1 WHERE id=p_event AND wake_token=p_token AND completed_at IS NULL AND (lease_until IS NULL OR lease_until < now()) RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.claim_admin_alert(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_admin_alert(uuid,uuid,uuid) TO service_role;
CREATE FUNCTION public.capture_admin_activity() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; summary text; heading text; dest text; sid uuid; ek text;
BEGIN
 IF TG_TABLE_NAME='profiles' THEN
  k:='signup'; heading:='New account.'; summary:=NEW.username || ' joined Flea.'; dest:='/admin/users'; sid:=NEW.user_id; ek:='signup:' || sid;
 ELSIF TG_TABLE_NAME='contact_submissions' THEN
  k:='contact'; heading:='New contact.'; summary:='A new contact inquiry needs your attention.'; dest:='/admin?section=contact'; sid:=NEW.id; ek:='contact:' || sid;
 ELSIF TG_TABLE_NAME='chat_messages' THEN
  IF NEW.sender_type <> 'user' THEN RETURN NEW; END IF;
  k:='support'; heading:='New support message.'; summary:='A user has sent a support message.'; dest:='/admin?section=support'; sid:=NEW.id; ek:='support:' || sid;
 ELSIF TG_TABLE_NAME='orders' THEN
  IF (NEW.refund_escalated_at IS NOT NULL AND OLD.refund_escalated_at IS NULL) OR (NEW.refund_declined_at IS NOT NULL AND OLD.refund_declined_at IS NULL) OR (NEW.disputed_at IS NOT NULL AND OLD.disputed_at IS NULL) THEN
   k:='dispute'; heading:='Dispute needs review.'; summary:='An order needs your attention.'; dest:='/admin/refunds'; sid:=NEW.id; ek:='dispute:' || sid || ':' || coalesce(NEW.refund_escalated_at,NEW.refund_declined_at,NEW.disputed_at)::text;
  ELSE RETURN NEW; END IF;
 END IF;
 INSERT INTO public.admin_activity(kind,source_id,event_key,title,message,path) VALUES(k,sid,ek,heading,summary,dest) ON CONFLICT(event_key) DO NOTHING;
 PERFORM public.dispatch_admin_alerts();
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.capture_admin_activity() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER admin_account_activity AFTER INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.capture_admin_activity();
CREATE TRIGGER admin_contact_activity AFTER INSERT ON public.contact_submissions FOR EACH ROW EXECUTE FUNCTION public.capture_admin_activity();
CREATE TRIGGER admin_support_activity AFTER INSERT ON public.chat_messages FOR EACH ROW EXECUTE FUNCTION public.capture_admin_activity();
CREATE TRIGGER admin_dispute_activity AFTER UPDATE OF refund_escalated_at,refund_declined_at,disputed_at ON public.orders FOR EACH ROW EXECUTE FUNCTION public.capture_admin_activity();
SELECT cron.schedule('admin-alert-recovery','17 * * * *','SELECT public.dispatch_admin_alerts();');