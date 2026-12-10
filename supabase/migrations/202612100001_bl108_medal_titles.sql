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


-- BL-107b: the member is addressed in the plural everywhere (test/glossary.test.mjs guards the client),
-- and the server's notification texts said "שלך" / "אותך". The four functions that write them are
-- redefined here with the same bodies, signatures and settings as their latest versions
-- (202610260001 for the two circle triggers, 202611080002 for reminder_push_due, 202611100002 for
-- reset_notify_requested); only the words change. create or replace keeps every grant and revoke.
create or replace function public.notif_on_reaction()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_post public.workout_posts;
  v_name text;
  v_circle text;
begin
  select * into v_post from public.workout_posts p where p.id = new.post_id;
  if not found or v_post.author_id = new.user_id then return null; end if;
  select pr.display_name into v_name from public.profiles pr where pr.id = new.user_id;
  select c.name into v_circle from public.clubs c where c.id = v_post.club_id;

  perform public.notif_create(
    v_post.author_id, 'reaction', 'community',
    'עידוד חדש על הפוסט שלכם',
    chr(8296) || coalesce(v_name, '') || chr(8297) || ' הגיב/ה לפוסט שלכם במעגל ' || chr(8296) || coalesce(v_circle, '') || chr(8297),
    'post', new.post_id,
    '/circles?c=' || v_post.club_id::text || '&post=' || new.post_id::text,
    v_post.club_id, new.user_id);
  return null;
end $$;

create or replace function public.notif_on_training_partner_tag()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_post public.workout_posts;
  v_name text;
  v_circle text;
begin
  if new.confirmed_at is not null then return null; end if;
  select * into v_post from public.workout_posts p where p.id = new.post_id;
  if not found then return null; end if;
  select pr.display_name into v_name from public.profiles pr where pr.id = new.tagged_by;
  select c.name into v_circle from public.clubs c where c.id = v_post.club_id;

  perform public.notif_create(
    new.tagged_user_id, 'trained_together', 'community',
    'תיוג לאימון משותף מחכה לאישור שלכם',
    chr(8296) || coalesce(v_name, '') || chr(8297) || ' תייג/ה אתכם באימון במעגל ' || chr(8296) || coalesce(v_circle, '') || chr(8297),
    'post', new.post_id,
    '/circles?c=' || v_post.club_id::text || '&post=' || new.post_id::text,
    v_post.club_id, new.tagged_by);
  return null;
end $$;

create or replace function public.reminder_push_due(p_now timestamptz default now())
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_local timestamp := coalesce(p_now, now()) at time zone 'Asia/Jerusalem';
  v_today date := v_local::date;
  v_dow integer := extract(dow from v_local)::integer;
  v_slot integer := extract(hour from v_local)::integer * 60 + (extract(minute from v_local)::integer / 15) * 15;
  v_sid uuid;
  v_written integer := 0;
  r record;
begin
  for r in
    select rp.user_id
      from public.reminder_prefs rp
      join public.profiles pr on pr.id = rp.user_id and pr.deleted_at is null
     where v_dow = any (rp.workout_days)
       and rp.workout_hour * 60 + rp.workout_minute between v_slot and v_slot + 14
       and public.notif_pref_allows(rp.user_id, 'workout_reminder')
  loop
    v_sid := md5(r.user_id::text || ':workout:' || v_today::text)::uuid;
    if exists (select 1 from public.notifications n
                where n.user_id = r.user_id and n.type = 'workout_reminder' and n.source_id = v_sid) then
      continue;
    end if;
    insert into public.notifications (user_id, type, category, title, body, source_type, source_id, deep_link)
    values (r.user_id, 'workout_reminder', 'training', 'זמן לאימון',
            'הגיע הזמן שבחרתם לאימון. נתראה בסט הראשון.', 'reminder', v_sid, '/tab/add');
    v_written := v_written + 1;
  end loop;

  -- The weekly summary: one push on the day and time the member chose. The numbers are computed on the
  -- device when the screen opens (the training log never reaches the server), so the text has none.
  for r in
    select rp.user_id
      from public.reminder_prefs rp
      join public.profiles pr on pr.id = rp.user_id and pr.deleted_at is null
     where rp.digest_day = v_dow
       and rp.digest_hour * 60 + rp.digest_minute between v_slot and v_slot + 14
       and public.notif_pref_allows(rp.user_id, 'weekly_digest')
  loop
    v_sid := md5(r.user_id::text || ':digest:' || v_today::text)::uuid;
    if exists (select 1 from public.notifications n
                where n.user_id = r.user_id and n.type = 'weekly_digest' and n.source_id = v_sid) then
      continue;
    end if;
    insert into public.notifications (user_id, type, category, title, body, source_type, source_id, deep_link)
    values (r.user_id, 'weekly_digest', 'training', 'הסיכום השבועי שלכם מוכן',
            'ראו מה השגתם השבוע. נגיעה אחת פותחת.', 'reminder', v_sid, '/tab/history');
    v_written := v_written + 1;
  end loop;
  return v_written;
end $$;

create or replace function public.reset_notify_requested(p_user uuid, p_ready_at timestamptz)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_user is null then return null; end if;
  insert into public.notifications (user_id, type, category, title, body, source_type, source_id, deep_link)
  values (p_user, 'reset_requested', 'training', 'התבקש איפוס לסיסמה שלכם',
          -- CHANGE: "בעוד 12 שעות" -> "בעוד שעה".
          'לא אתם? פתחו את האפליקציה ובטלו. בלי ביטול, הסיסמה תתאפס בעוד שעה.',
          'reset', gen_random_uuid(), '/tab/reset')
  returning id into v_id;
  return v_id;
end $$;

commit;
