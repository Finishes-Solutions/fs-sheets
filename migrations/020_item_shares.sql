-- ADM-07: reports, dashboards, forms and folders can be shared on their own (people and groups).
ALTER TABLE shares DROP CONSTRAINT IF EXISTS shares_resource_type_check;
ALTER TABLE shares ADD CONSTRAINT shares_resource_type_check CHECK (resource_type IN ('workspace','sheet','folder','report','dashboard','form'));
