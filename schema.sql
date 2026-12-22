-- Run once in Supabase > SQL Editor
create table admins (user_id uuid primary key references auth.users on delete cascade);
alter table admins enable row level security;

create table shops (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9-]+$'),
  name text not null, area text not null, address text not null,
  phone text not null, map_url text,
  opens time not null default '08:00', closes time not null default '22:00',
  active boolean not null default true,
  removed_at timestamptz,
  is_default boolean not null default false,
  prices jsonb not null default '{"bw1":3,"bw2":5,"col1":10,"col2":15,"micro_bw":5,"micro_col1":10,"micro_col2":15,"passport":50}',
  created_at timestamptz not null default now(),
  check (not is_default or (active and removed_at is null))
);
create unique index one_default on shops (is_default) where is_default;
alter table shops enable row level security;

create function is_admin() returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from admins where user_id = auth.uid()) $$;

create policy "public sees shops" on shops for select using (removed_at is null or is_admin());
create policy "admin adds" on shops for insert to authenticated with check (is_admin());
create policy "admin edits" on shops for update to authenticated using (is_admin()) with check (is_admin());
grant select on shops to anon, authenticated;
grant insert, update on shops to authenticated;

create function set_default_shop(shop uuid) returns void language plpgsql security definer set search_path = public
as $$ begin
  if not is_admin() then raise exception 'Admins only'; end if;
  update shops set is_default = false where is_default;
  update shops set is_default = true where id = shop and active and removed_at is null;
  if not found then raise exception 'Enable this shop first'; end if;
end $$;
revoke execute on function set_default_shop from public, anon;
grant execute on function set_default_shop to authenticated;

insert into shops (slug,name,area,address,phone,map_url,is_default) values
('shivkanya','Shivkanya Multiservices & Stationery','Padegaon',
 'Police Colony, Padegaon, Chhatrapati Sambhajinagar, Maharashtra','8208888015',
 'https://share.google/Nw8X6NNyxGcl8xZxr',true);
