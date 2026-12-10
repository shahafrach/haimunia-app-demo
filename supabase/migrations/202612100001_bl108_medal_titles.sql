begin;

-- BL-108: the consistency medals count lifetime weeks met, never a run (decisions.md: a missed
-- week resets nothing; BL-106 moved the client to BoxLogProgress.weeksMetEver). The seed in
-- 202608280020 still names them as runs ("חודש ברצף", "... שבועות ברצף"). Forward only: the
-- codes, thresholds and config stay, so every earned row in member_achievements stays earned;
-- only the words change, to match the client's own copy (src/community/achievements.js).
update public.achievement_definitions set
  name = '4 שבועות ביעד',
  description = 'היעד השבועי הושג ארבע פעמים. שבוע שלא הושג לא מוחק כלום.'
where code = 'consistency_weeks_4';
update public.achievement_definitions set
  name = '12 שבועות ביעד',
  description = 'היעד השבועי הושג שתים עשרה פעמים. שבוע שלא הושג לא מוחק כלום.'
where code = 'consistency_weeks_12';
update public.achievement_definitions set
  name = '26 שבועות ביעד',
  description = 'היעד השבועי הושג עשרים ושש פעמים. שבוע שלא הושג לא מוחק כלום.'
where code = 'consistency_weeks_26';
update public.achievement_definitions set
  name = '52 שבועות ביעד',
  description = 'היעד השבועי הושג חמישים ושתיים פעמים. שבוע שלא הושג לא מוחק כלום.'
where code = 'consistency_weeks_52';

commit;
