-- 产品设计部数字工作台 · Supabase 云端表初始化
-- 在 Supabase 控制台左侧 SQL Editor 中新建查询，粘贴全部内容后点 Run。

create table if not exists public.workbench_data (
  id text primary key,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.workbench_data enable row level security;

-- RLS 策略之外，还必须给 anon 角色表权限，否则会报 permission denied
grant usage on schema public to anon;
grant select, insert, update on public.workbench_data to anon;

-- 允许所有持有 anon key 的成员读取共享数据
drop policy if exists "workbench anon select" on public.workbench_data;
create policy "workbench anon select"
  on public.workbench_data for select to anon using (true);

-- 允许所有成员写入（首次创建记录）
drop policy if exists "workbench anon insert" on public.workbench_data;
create policy "workbench anon insert"
  on public.workbench_data for insert to anon with check (true);

-- 允许所有成员更新同一份记录（后写覆盖先写）
drop policy if exists "workbench anon update" on public.workbench_data;
create policy "workbench anon update"
  on public.workbench_data for update to anon using (true) with check (true);
