CREATE OR REPLACE FUNCTION public.capture_admin_activity()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE k text; summary text; heading text; dest text; sid uuid; ek text;
BEGIN
 IF TG_TABLE_NAME='profiles' THEN
  IF NEW.username IS NULL OR NEW.username ~ '^@?user_([0-9]+|[0-9a-f]{8})$' THEN RETURN NEW; END IF;
  k:='signup'; heading:='New account.'; summary:='@' || ltrim(NEW.username,'@') || ' joined Flea.'; dest:='/seller/' || NEW.user_id; sid:=NEW.user_id; ek:='signup:' || sid;
  UPDATE public.admin_activity SET message=summary,path=dest WHERE event_key=ek;
  UPDATE public.notifications n SET message=summary,related_user_id=sid FROM public.admin_activity a WHERE a.event_key=ek AND n.id=a.id AND n.type='admin_signup';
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
$function$;
CREATE TRIGGER admin_account_username_activity AFTER UPDATE OF username ON public.profiles FOR EACH ROW WHEN (OLD.username IS DISTINCT FROM NEW.username) EXECUTE FUNCTION public.capture_admin_activity();