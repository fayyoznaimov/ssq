-- read only: md5 of the REAL data (rows outside the mock ranges of the marked tables; kept seed objects and the
-- admin's own links whole) and of every sequence; the same before and after the removal = the real data intact
DO $rfp$
DECLARE t text; lo bigint; hi bigint; cmt text; cond text; n bigint; h text; total text := '';
BEGIN
  FOR t IN SELECT unnest(ARRAY['user', 'company', 'company_filler', 'user_filler', 'group', 'filler', 'collection', 'deal_stage',
                               'task_type', 'setting', 'messenger_account', 'email_transporter', 'bot_account',
                               'messenger_ignore', 'email_template', 'ai_usage', 'migrations']) LOOP
    cmt := obj_description(to_regclass(format('public.%I', t || '_id_seq')), 'pg_class');
    cond := 'TRUE';
    IF cmt ~ '^parisa-mock [0-9]+-[0-9]+$' AND t IN ('user', 'company', 'company_filler', 'user_filler', 'group') THEN
      lo := split_part(split_part(cmt, ' ', 2), '-', 1)::bigint; hi := split_part(split_part(cmt, ' ', 2), '-', 2)::bigint;
      cond := format('NOT (id BETWEEN %s AND %s)', lo, hi);
    END IF;
    EXECUTE format('SELECT count(*), coalesce(md5(string_agg(x::text, E''\n'' ORDER BY x::text)), ''-'') FROM %I x WHERE %s', t, cond) INTO n, h;
    RAISE NOTICE '% % %', rpad(t, 18), lpad(n::text, 5), left(h, 12);
    total := total || h;
  END LOOP;
  SELECT md5(string_agg(c.relname || '=' || pg_sequence_last_value(c.oid)::text || '/' || coalesce(obj_description(c.oid, 'pg_class'), ''), ',' ORDER BY c.relname))
    INTO h FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace WHERE ns.nspname = 'public' AND c.relkind = 'S';
  RAISE NOTICE 'sequences (last value and mark): %', left(h, 12);
  RAISE NOTICE 'REAL DATA: %', left(md5(total), 12);
END
$rfp$;
