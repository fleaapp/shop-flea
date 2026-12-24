DO $migration$
DECLARE signature regprocedure; definition text;
BEGIN
  FOREACH signature IN ARRAY ARRAY['public.seller_is_available(uuid)'::regprocedure, 'public.get_home_feed(integer,integer)'::regprocedure]
  LOOP
    definition := pg_get_functiondef(signature);
    IF position('10 days' IN definition) = 0 THEN RAISE EXCEPTION 'Expected inactivity cutoff missing in %', signature; END IF;
    EXECUTE replace(definition, '10 days', '30 days');
  END LOOP;
  definition := pg_get_viewdef('public.seller_profiles'::regclass, true);
  IF position('10 days' IN definition) = 0 OR position('11 days' IN definition) = 0 THEN RAISE EXCEPTION 'Expected seller availability markers missing'; END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.seller_profiles AS ' || replace(replace(definition, '10 days', '30 days'), '11 days', '31 days');
END;
$migration$;