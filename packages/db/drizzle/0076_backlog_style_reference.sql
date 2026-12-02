CREATE TABLE backlog_style_references (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
 file_name text NOT NULL,
 mime text NOT NULL CHECK(mime IN ('image/png','image/jpeg','image/webp')),
 base64 text NOT NULL CHECK(length(base64) BETWEEN 1 AND 2796204),
 sha256 text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE content_backlog ADD COLUMN style_reference_id uuid REFERENCES backlog_style_references(id);
