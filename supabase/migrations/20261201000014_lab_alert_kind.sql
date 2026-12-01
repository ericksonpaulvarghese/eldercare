-- Lab results can raise alerts. Added in its own migration: a new enum value can only be used
-- after the transaction that adds it has committed.
alter type public.alert_kind add value if not exists 'lab_result';
