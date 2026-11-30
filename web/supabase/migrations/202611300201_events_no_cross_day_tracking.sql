-- events（行動ログ）を、個人を日をまたいで追えない形にする（U3-S1・U3-B1・U2-S2）。
--
-- 本人の決まり（運営者のサーバーに利用者の個人の情報を置かない・アクセスの数え方も個人を
-- 日をまたいで追える形で持たない）に合わせる。
--
-- 1) user_id を記録しない。BEFORE INSERT の trigger が new.user_id を常に null にする
--    （クライアントが送っても、ログイン中でも残らない）。列は残す（古い画面の送信を壊さないため）。
-- 2) 流量制限は events の user_id 列を数えるのをやめ、短命の別表 events_rate_counters で数える。
--    持つのは「uid のハッシュ（または匿名全体の印）」「分の区切り」「回数」だけで、
--    2 分より古い行は insert のたびに消す。上限の値（1 人 1 分 30 件・匿名全体 1 分 2000 件）は変えない。
--    数え方は直前 60 秒の窓から、分の区切りごとの窓に変わる。
-- 3) 保持期間: purge_expired_events() が、終わった日（JST）を日別・種類別の件数
--    （events_daily_counts、識別子なし）へまとめ、7 日より前の元の行を消す。
--    毎日の実行は 202611300202（pg_cron）で登録する。
-- 4) props は画面（web/src/lib/analytics.ts の EventPropsMap と via）が送る鍵だけを許し、
--    値はスカラーだけ、大きさは 512 バイトまでにする。既存の行は検査しない（NOT VALID）。
-- 5) events_summary_daily は、まとめ済みの日を events_daily_counts から、元の行が残る日を events から出す。
--    unique_users は数えられなくなるので常に null（列の形は変えない）。
-- 6) 適用時点で残っている行も、user_id を外し、session_id を日ごとに別の値へ置き換える
--    （同じ日の中の重複の数は保つ。置き換えの元は保存しない）。この前に 3) を 1 回走らせ、
--    7 日より前の行はまとめてから消す。
--
-- 適用すると戻せない操作: 7 日より前の元の行の削除と、残る行の user_id・session_id の書き換え。
-- 適用前の件数は events を読み取りで数えて確かめる。バックアップ（nightly）には最大 30 日分の旧形式の行が残る。
--
-- rollback（形だけ戻す。消した行と書き換えた識別子は戻らない）:
--   select cron.unschedule('events-retention-daily');  -- 202611300202 を適用していた場合
--   202609180103_v0.9_events_rate_limit_namespace.sql の enforce_events_rate_limit を create or replace で流し直す
--   202607070302_v0.2.0_kpi_events.sql の events_summary_daily を create or replace で流し直す
--   alter table public.events drop constraint if exists events_props_allowlist;
--   alter table public.events drop constraint if exists events_props_small;
--   drop function if exists public.purge_expired_events();
--   drop table if exists public.events_daily_counts;
--   drop table if exists public.events_rate_counters;

begin;

-- ---------------------------------------------------------------------
-- 2) 流量制限の短命の表（クライアントからは読めも書けもしない）
-- ---------------------------------------------------------------------
create table if not exists public.events_rate_counters (
  bucket bigint not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket, window_start)
);

create index if not exists events_rate_counters_window_idx
  on public.events_rate_counters (window_start);

alter table public.events_rate_counters enable row level security;
revoke all on public.events_rate_counters from public, anon, authenticated;
grant select, insert, update, delete on public.events_rate_counters to service_role;

-- ---------------------------------------------------------------------
-- 3) 日別・種類別の件数（識別子を持たない）
-- ---------------------------------------------------------------------
create table if not exists public.events_daily_counts (
  day date not null,
  event_type text not null,
  event_count bigint not null,
  unique_sessions bigint not null,
  primary key (day, event_type)
);

alter table public.events_daily_counts enable row level security;
revoke all on public.events_daily_counts from public, anon, authenticated;
grant select, insert, update, delete on public.events_daily_counts to service_role;

-- ---------------------------------------------------------------------
-- 1) + 2) trigger 本体
-- ---------------------------------------------------------------------
create or replace function public.enforce_events_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_is_anonymous boolean;
  v_window timestamptz := date_trunc('minute', now());
  v_hits integer;
begin
  -- auth.users を引けない場合は匿名扱いに倒し、全体上限を迂回させない。
  v_is_anonymous := coalesce(
    (select u.is_anonymous from auth.users u where u.id = v_uid),
    true
  );

  -- 行動ログには利用者 ID を残さない（日をまたいで同じ人を追えないようにする）。
  new.user_id := null;
  -- 時刻はサーバーで確定する。
  new.created_at := now();

  -- 2 分より古い数え札は残さない。
  delete from public.events_rate_counters c
  where c.window_start < v_window - interval '1 minute';

  -- 1 人あたりの制限は、サーバーが確定した uid がある経路にだけかける。
  -- 未ログインの申告値（session_id・user_id）は数え方に使わない。
  if v_uid is not null then
    insert into public.events_rate_counters as c (bucket, window_start, hits)
    values (hashtextextended('events:' || v_uid::text, 0), v_window, 1)
    on conflict (bucket, window_start) do update set hits = c.hits + 1
    returning c.hits into v_hits;

    if v_hits > 30 then
      raise exception using
        errcode = 'P0001',
        message = 'events rate limit exceeded';
    end if;
  end if;

  if v_is_anonymous then
    insert into public.events_rate_counters as c (bucket, window_start, hits)
    values (hashtextextended('events:anon-global', 0), v_window, 1)
    on conflict (bucket, window_start) do update set hits = c.hits + 1
    returning c.hits into v_hits;

    if v_hits > 2000 then
      raise exception using
        errcode = 'P0001',
        message = 'anonymous events global rate limit exceeded';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_events_rate_limit() from public, anon, authenticated;

drop trigger if exists events_rate_limit on public.events;
create trigger events_rate_limit
  before insert on public.events
  for each row execute function public.enforce_events_rate_limit();

-- ---------------------------------------------------------------------
-- 4) props の鍵・値・大きさ（既存の 2048 バイトの上限はそのまま残す）
-- ---------------------------------------------------------------------
alter table public.events drop constraint if exists events_props_allowlist;
alter table public.events
  add constraint events_props_allowlist check (
    jsonb_typeof(props) = 'object'
    and (props - (case event_type
      when 'search' then array['prefecture', 'result_count', 'source', 'via']
      when 'favorite_add' then array['prefecture', 'via']
      when 'memo_save' then array['prefecture', 'via']
      when 'detail_open' then array['prefecture', 'via']
      when 'compare_view' then array['count', 'via']
      when 'ad_click' then array['ad_slot', 'placement', 'prefecture', 'via']
      else array[]::text[]
    end)) = '{}'::jsonb
    -- strict: lax mode unwraps arrays before the filter, so ["x"] and [] would pass as scalars.
    and not jsonb_path_exists(props, 'strict $.* ? (@.type() == "object" || @.type() == "array")')
  ) not valid;

alter table public.events drop constraint if exists events_props_small;
alter table public.events
  add constraint events_props_small check (pg_column_size(props) <= 512) not valid;

-- ---------------------------------------------------------------------
-- 3) 保持期間の処理
-- ---------------------------------------------------------------------
create or replace function public.purge_expired_events()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_today_start timestamptz := v_today::timestamp at time zone 'Asia/Tokyo';
  -- 元の行を残す日数（JST の日単位）。
  v_keep_from timestamptz := (v_today - 7)::timestamp at time zone 'Asia/Tokyo';
begin
  -- 終わった日をまとめる。元の行は日の区切りでしか消さないので、残っている日は欠けていない。
  insert into public.events_daily_counts as d (day, event_type, event_count, unique_sessions)
  select (e.created_at at time zone 'Asia/Tokyo')::date, e.event_type, count(*), count(distinct e.session_id)
  from public.events e
  where e.created_at < v_today_start
  group by 1, 2
  on conflict (day, event_type) do update
    set event_count = excluded.event_count,
        unique_sessions = excluded.unique_sessions;

  delete from public.events e where e.created_at < v_keep_from;

  delete from public.events_rate_counters c
  where c.window_start < date_trunc('minute', now()) - interval '1 minute';
end;
$$;

revoke all on function public.purge_expired_events() from public, anon, authenticated;
grant execute on function public.purge_expired_events() to service_role;

-- ---------------------------------------------------------------------
-- 5) 集計 view（列の名前と型は変えない。閲覧は admin_users だけ）
-- ---------------------------------------------------------------------
create or replace view public.events_summary_daily as
with gate as (
  select exists (select 1 from public.admin_users a where a.user_id = auth.uid()) as ok
),
raw_start as (
  select (min(e.created_at) at time zone 'Asia/Tokyo')::date as day from public.events e
)
select
  d.day,
  d.event_type,
  d.event_count,
  d.unique_sessions,
  null::bigint as unique_users
from public.events_daily_counts d
where (select ok from gate)
  and d.day < coalesce((select day from raw_start), 'infinity'::date)
union all
select
  (e.created_at at time zone 'Asia/Tokyo')::date,
  e.event_type,
  count(*),
  count(distinct e.session_id),
  null::bigint
from public.events e
where (select ok from gate)
group by 1, 2;

-- ---------------------------------------------------------------------
-- 6) 適用時点の行: 古い日をまとめて消し、残りから利用者 ID と日をまたぐ識別子を外す
-- ---------------------------------------------------------------------
select public.purge_expired_events();

update public.events set user_id = null where user_id is not null;

update public.events e
set session_id = md5(s.salt || ':' || e.session_id)
from (
  select r.day, gen_random_uuid()::text as salt
  from (select distinct (created_at at time zone 'Asia/Tokyo')::date as day from public.events) r
) s
where e.session_id is not null
  and (e.created_at at time zone 'Asia/Tokyo')::date = s.day;

commit;
