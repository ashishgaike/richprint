-- Run once in Supabase > SQL Editor, after schema.sql
create sequence order_seq start 1001;
create table orders (
  id uuid primary key default gen_random_uuid(),
  order_no bigint unique not null default nextval('order_seq'),
  shop_id uuid not null references shops,
  customer_name text not null, mobile text not null check (mobile ~ '^[6-9][0-9]{9}$'),
  pickup_code text not null default lpad(floor(random()*10000)::text,4,'0'),
  status text not null default 'New' check (status in ('New','Printing','Ready','Collected','Cancelled')),
  payment text not null default 'shop', total numeric not null default 0, cancel_reason text,
  created_at timestamptz not null default now(), paid_at timestamptz, printing_at timestamptz,
  ready_at timestamptz, collected_at timestamptz, cancelled_at timestamptz
);
create table order_files (
  id bigint generated always as identity primary key,
  order_id uuid not null references orders on delete cascade,
  path text not null unique, file_name text not null, options jsonb not null, price numeric not null
);
alter table orders enable row level security;
alter table order_files enable row level security;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('orders','orders',false,26214400,array['application/pdf','image/jpeg','image/png']);
create policy "customers upload" on storage.objects for insert to anon, authenticated
with check (bucket_id = 'orders');

create function place_order(shop uuid, cname text, cmobile text, items jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare p jsonb; o orders; i jsonb; sides int; n int; copies int; one numeric; two numeric; cost numeric; sum numeric := 0;
begin
  select prices into p from shops where id = shop and active and removed_at is null;
  if p is null then raise exception 'This shop is not available'; end if;
  if length(trim(cname)) not between 1 and 60 or jsonb_array_length(items) not between 1 and 20
    then raise exception 'Check your name and files'; end if;
  insert into orders (shop_id,customer_name,mobile) values (shop,trim(cname),cmobile) returning * into o;
  for i in select * from jsonb_array_elements(items) loop
    copies := (i->>'copies')::int; n := (i->>'nup')::int; sides := ceil((i->>'pages')::numeric / n);
    if copies is null or copies not between 1 and 100 or sides is null or sides not between 1 and 2000
       or n not in (1,2,4) or i->>'service' not in ('bw','colour','passport')
       or not exists (select 1 from storage.objects where bucket_id='orders' and name=i->>'path')
      then raise exception 'Check the file options'; end if;
    if i->>'service' = 'passport' then cost := (p->>'passport')::numeric * copies;
    else
      if i->>'service' = 'bw' then
        one := (p->>(case when n>1 then 'micro_bw' else 'bw1' end))::numeric;
        two := case when n>1 then 2*one else (p->>'bw2')::numeric end;
      else
        one := (p->>(case when n>1 then 'micro_col1' else 'col1' end))::numeric;
        two := (p->>(case when n>1 then 'micro_col2' else 'col2' end))::numeric;
      end if;
      cost := copies * case when (i->>'both')::boolean then (sides/2)*two + (sides%2)*one else sides*one end;
    end if;
    insert into order_files (order_id,path,file_name,options,price)
      values (o.id, i->>'path', left(i->>'name',200), i - 'path' - 'name', cost);
    sum := sum + cost;
  end loop;
  update orders set total = sum where id = o.id;
  return json_build_object('order_no',o.order_no,'pickup_code',o.pickup_code,'total',sum);
end $$;

create function track_order(num bigint, cmobile text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('status',o.status,'total',o.total,'pickup_code',o.pickup_code,
    'shop',s.name,'placed',o.created_at,'reason',o.cancel_reason)
  from orders o join shops s on s.id=o.shop_id where o.order_no=num and o.mobile=cmobile $$;
grant execute on function place_order, track_order to anon, authenticated;
