REVOKE ALL ON TABLE public.admin_activity FROM anon, authenticated;
GRANT SELECT(id,kind,source_id,title,message,path,created_at) ON public.admin_activity TO authenticated;
GRANT ALL ON TABLE public.admin_activity TO service_role;