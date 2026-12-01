-- Owner-assigned visual catalogue categories. Existing approvals remain valid and uncategorized.
ALTER TABLE agent_approved_assets ADD COLUMN category text NOT NULL DEFAULT 'UNCATEGORIZED'
 CHECK(category IN ('UNCATEGORIZED','SCENE','WARDROBE','LOCATION','EQUIPMENT','CHARACTER'));
