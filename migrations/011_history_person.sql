-- TBX-02: undo steps belong to a person. Undo reverts the signed-in person's own newest change on the sheet on
-- screen (not whoever saved last), so each step records who made it and the label they saw.
-- person: 'u:<user id>' (signed in), 't:<tester name>' / 'c:<tab id>' (no sign-in), 's:<system>' (forms, automations).
ALTER TABLE history ADD COLUMN person text NOT NULL DEFAULT '';
ALTER TABLE history ADD COLUMN actor text NOT NULL DEFAULT '';
ALTER TABLE history ADD COLUMN label text NOT NULL DEFAULT '';
ALTER TABLE redo_history ADD COLUMN person text NOT NULL DEFAULT '';
ALTER TABLE redo_history ADD COLUMN actor text NOT NULL DEFAULT '';
ALTER TABLE redo_history ADD COLUMN label text NOT NULL DEFAULT '';
CREATE INDEX history_person ON history (person, id);
CREATE INDEX redo_history_person ON redo_history (person, id);
