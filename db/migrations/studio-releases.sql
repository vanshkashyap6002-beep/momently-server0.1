-- Additive. Apply before enabling CHERMO_STUDIO_ENABLED. No catalogue backfill.
CREATE TABLE IF NOT EXISTS studio_releases (
 template_id text NOT NULL REFERENCES templates(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK (revision >= 0),
 design_key text NOT NULL,
 archived boolean NOT NULL DEFAULT false,
 note text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(template_id,revision)
);
