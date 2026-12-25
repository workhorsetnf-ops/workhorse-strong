-- Update 226: your Initial Consultation questions
-- Run once in the Workhorse Strong Supabase SQL Editor. Safe to re-run (it puts these questions back).
-- Consultations you've already saved keep their notes.
-- "-" = a question, ">" = a reminder only the coach sees, anything else = a heading.
do $do$
declare q text := $t$General
- What are your fitness and/or athletic experiences?
- Have you ever had a coach before? If so, what did you like and/or dislike about that experience?

Exercise
- What type of fitness do you enjoy doing?
- What are you excited to do in the gym?
- What makes you dread going to the gym?
- How capable do you feel in the gym?

Priorities and Values
- What is in your personal space?
- Where do you spend most of your energy?
- Where do you focus the most? Where do you focus your thoughts? Your emotions?
- What do you love talking about to others?
- Where are you most organized?

Nutrition/Behavior
- Take me through a normal day, from wake-up to bed.
- How is your energy throughout the day?
- How much sunshine do you get in a day?
- What is the quality of your sleep?
- How many bowel movements do you have per day? What is the quality of those bowel movements?
- What are your stress levels?
- How often do you move during the day?
- How is your food hygiene?

Goals
- What are your goals?
> Begin linking priorities/values to their goals.
- What goals have you set that show signs of coming true?
- What can I do to help you reach those goals?$t$;
begin
  update consultation_templates set body = q, position = 0 where name = 'Initial Consultation';
  if not found then
    insert into consultation_templates (name, body, position) values ('Initial Consultation', q, 0);
  end if;
end $do$;
