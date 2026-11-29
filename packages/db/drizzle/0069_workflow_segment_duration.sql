ALTER TABLE workflow_resource_settings ADD COLUMN h3_segment_seconds integer NOT NULL DEFAULT 8 CHECK (h3_segment_seconds BETWEEN 4 AND 9);
