-- ===== REST DAY LOGS AREN'T WORKOUTS (Update 238) =====
-- Safe to re-run. Sets logged on a "Rest day" / "Off day" card (steps, mobility)
-- were saved as a normal workout, so the week showed one extra completed session.
-- This re-tags the ones already logged. Nothing is deleted: the entries stay in
-- the client's logs. Same label rule as isRestDay() in src/lib/dashboard.js.
update workout_logs w set session_track = 'lifestyle'
from program_exercises e join program_days d on d.id = e.day_id
where e.id = w.exercise_id
  and w.session_track <> 'lifestyle'
  and d.day_label ~* '^\s*(rest\M(?![[:space:]-]*pause)|off\s*(day)?\s*$)';
