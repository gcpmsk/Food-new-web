-- Existing Satyam Website database: apply once as database owner.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'satyam_website' OR to_regclass('public.web_sessions') IS NULL THEN
    RAISE EXCEPTION 'Select initialized satyam_website first';
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS admin_credential (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  salt text NOT NULL, verifier text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS phone_login_used (
  digest text PRIMARY KEY, used_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT,INSERT,UPDATE ON admin_credential TO satyam_app;
GRANT INSERT ON phone_login_used TO satyam_app;
COMMIT;
