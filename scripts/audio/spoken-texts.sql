-- Every Kazakh text the app can read aloud, one per line: what the exercises show, plus the phrases
-- src/core/session.ts builds from them for its repeats and right-or-wrong checks. Run on a database
-- built by supabase/tests/run.sh.
with live as (
  select e.type, e.prompt as p
  from exercises e
  join lessons l on l.id = e.lesson_id
  join units u on u.id = l.unit_id
  where e.status = 'active' and l.status = 'active' and u.status = 'active'
),
shown(kk, en) as (
  select p->>'promptKk', null from live where type in ('TRANSLATE_KK_EN', 'MULTIPLE_CHOICE')
  union all select p->>'sentenceKk', null from live where type = 'SPOT_MISTAKE'
  union all select p->>'lineKk', null from live where type = 'CHOOSE_REPLY'
  union all select x->>'kazakh', x->>'english' from live, jsonb_array_elements(p->'pairs') x where type = 'MATCH_PAIRS'
  union all select x->>'kk', null from live, jsonb_array_elements(p->'examples') x where type = 'TEACH'
  union all select native, english from vocab
  -- Built by session.ts.
  union all select p->'fix'->>'kk', p->'fix'->>'en' from live where type = 'SPOT_MISTAKE'
  union all select p->>'correctAns', p->>'promptEn' from live where type = 'TYPE_ANSWER'
  union all select (select string_agg(w, ' ' order by i) from jsonb_array_elements_text(p->'correctAns') with ordinality t(w, i)), p->>'promptEn'
    from live where type = 'TRANSLATE_EN_KK'
  union all select (p->'sentenceKkParts'->>0) || o || (p->'sentenceKkParts'->>1), p->>'hintEn'
    from live, jsonb_array_elements_text(p->'options') o where type = 'FILL_BLANK' and p->>'hintEn' is not null
)
select distinct btrim(replace(kk, '*', '')) || case
    when en ~ '\?(\s*\([^)]*\))?$' and kk !~ '[.?!]$' then '?' else '' end
from shown
where btrim(coalesce(kk, '')) <> ''
order by 1;
