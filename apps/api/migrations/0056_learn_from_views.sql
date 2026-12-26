-- The channel is about everyday habits (joe's choice of 26 Dec 2026), while the weekly trend study still
-- looked at trading shorts. Only when the owner never set the topics himself.
UPDATE media_lab_settings SET topics = ARRAY['daily habits','focus and concentration','better sleep','phone addiction'], updated_at = now()
 WHERE updated_by = 'system:seed';
