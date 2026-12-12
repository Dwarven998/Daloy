-- Supabase publishes tables in "public" through its own web API. This app never
-- uses that API, so block it: RLS is enabled with no policies, and the API
-- roles lose their grants. The app connects as the table owner, which RLS does
-- not restrict. On other Postgres hosts the API roles don't exist and the
-- REVOKE step is skipped.
ALTER TABLE staff_users       ENABLE ROW LEVEL SECURITY;
ALTER TABLE events            ENABLE ROW LEVEL SECURITY;
ALTER TABLE registrations     ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_logs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE "session"         ENABLE ROW LEVEL SECURITY;
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format(
        'REVOKE ALL ON staff_users, events, registrations, audit_logs, email_logs, "session", schema_migrations FROM %I',
        api_role);
    END IF;
  END LOOP;
END $$;
