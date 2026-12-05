begin;

create table public.android_reading_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  book_id uuid not null references public.books(id) on delete cascade,
  revision uuid not null default gen_random_uuid(),
  state jsonb not null,
  primary key (user_id, book_id),
  check (jsonb_typeof(state) = 'object' and octet_length(state::text) <= 950000)
);

create index android_reading_state_book_id_idx on public.android_reading_state (book_id);

alter table public.android_reading_state enable row level security;
revoke all on public.android_reading_state from public, anon, authenticated;
grant select, insert on public.android_reading_state to authenticated;
grant update (state, revision) on public.android_reading_state to authenticated;

create policy android_reading_state_own on public.android_reading_state
  for all to authenticated
  using (
    user_id = (select auth.uid())
    and exists (select 1 from public.books where books.id = android_reading_state.book_id)
  )
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.books where books.id = android_reading_state.book_id)
  );

notify pgrst, 'reload schema';

commit;
