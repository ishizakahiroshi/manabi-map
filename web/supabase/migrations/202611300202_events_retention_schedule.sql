-- events の保持期間の処理（202611300201 の public.purge_expired_events）を毎日 1 回走らせる。
-- 時刻は 15:15 UTC（00:15 JST）。前の日（JST）が終わってから、まとめて古い行を消す。
-- pg_cron は Supabase の拡張。同じ名前で登録し直すと上書きになる。
--
-- rollback:
--   select cron.unschedule('events-retention-daily');

begin;

create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'events-retention-daily',
  '15 15 * * *',
  $$select public.purge_expired_events()$$
);

commit;
