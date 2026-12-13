-- Who the author wants feedback from: the whole group or the community lead (admin).
ALTER TABLE submissions ADD COLUMN feedback_from TEXT CHECK (feedback_from IS NULL OR feedback_from IN ('group', 'admin'));
