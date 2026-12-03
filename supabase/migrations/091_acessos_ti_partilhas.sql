-- =====================================================================
-- 091 · Ativos TI → Acessos: cada credencial só é vista por quem deve (03/12/2026)
--  * Admin / administrador (bizin_e_admin) vê e gere TODAS as credenciais.
--  * Qualquer colaborador pode criar credenciais: ficam em nome dele (acessos.dono_id),
--    e só ele (e os admins) as vê, edita e inativa.
--  * Os admins atribuem quem mais pode VER cada credencial (acessos_partilhas).
--    Quem recebe uma credencial só a vê e copia; não a edita.
--  * Gestor e marketing plus deixam de ver tudo: passam a ver só as suas e as atribuídas.
--  * Credenciais antigas (antes desta migração) ficam sem dono: só os admins as veem
--    até as atribuírem.
--  * Cofre: revelar exige poder ver; guardar a palavra-passe exige poder editar.
-- Idempotente. Ver docs/modulos/ferramentas.md (Ativos TI) e docs/04-seguranca.md.
-- =====================================================================

-- 1. Dono de cada credencial ---------------------------------------------------------
alter table public.acessos add column if not exists dono_id uuid references public.profiles(id) on delete set null;
alter table public.acessos alter column dono_id set default auth.uid();
create index if not exists acessos_dono_idx on public.acessos (dono_id);

-- 2. Partilhas (quem mais pode ver), com o mesmo tipo de id da tabela acessos ----------
do $$
declare
  tipo_id text;
begin
  select format_type(a.atttypid, a.atttypmod) into tipo_id
  from pg_attribute a
  where a.attrelid = 'public.acessos'::regclass and a.attname = 'id' and not a.attisdropped;

  execute format($t$
    create table if not exists public.acessos_partilhas (
      acesso_id %s not null references public.acessos(id) on delete cascade,
      user_id uuid not null references public.profiles(id) on delete cascade,
      atribuido_por uuid default auth.uid() references public.profiles(id) on delete set null,
      criado_em timestamptz not null default now(),
      primary key (acesso_id, user_id)
    )$t$, tipo_id);
end $$;
create index if not exists acessos_partilhas_user_idx on public.acessos_partilhas (user_id);
alter table public.acessos_partilhas enable row level security;

-- 3. Quem pode ver / editar uma credencial --------------------------------------------
create or replace function public.bizin_pode_ver_acesso(p_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    public.bizin_e_admin()
    or exists (select 1 from public.acessos a where a.id::text = p_id and a.dono_id = auth.uid())
    or exists (select 1 from public.acessos_partilhas s where s.acesso_id::text = p_id and s.user_id = auth.uid()),
    false);
$$;

-- (usada nas regras de acessos: security definer para não haver recursão entre as duas tabelas)
create or replace function public.bizin_acesso_partilhado_comigo(p_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.acessos_partilhas s where s.acesso_id::text = p_id and s.user_id = auth.uid());
$$;

create or replace function public.bizin_pode_editar_acesso(p_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    public.bizin_e_admin()
    or exists (select 1 from public.acessos a where a.id::text = p_id and a.dono_id = auth.uid()),
    false);
$$;
revoke all on function public.bizin_pode_ver_acesso(text) from public, anon;
revoke all on function public.bizin_pode_editar_acesso(text) from public, anon;
revoke all on function public.bizin_acesso_partilhado_comigo(text) from public, anon;
grant execute on function public.bizin_acesso_partilhado_comigo(text) to authenticated;
grant execute on function public.bizin_pode_ver_acesso(text) to authenticated;
grant execute on function public.bizin_pode_editar_acesso(text) to authenticated;

-- 4. RLS de acessos (apaga as regras antigas, exceto a do 2FA da 071) --------------------
do $$
declare
  r record;
begin
  for r in select policyname from pg_policies
           where schemaname = 'public' and tablename = 'acessos' and policyname <> 'mfa_obrigatorio' loop
    execute format('drop policy %I on public.acessos', r.policyname);
  end loop;
end $$;
alter table public.acessos enable row level security;

create policy acessos_ver on public.acessos for select to authenticated
  using (public.bizin_e_admin() or dono_id = auth.uid() or public.bizin_acesso_partilhado_comigo(id::text));
-- Criar: em nome próprio (o admin pode criar em nome de outra pessoa)
create policy acessos_criar on public.acessos for insert to authenticated
  with check (public.bizin_e_admin() or dono_id = auth.uid());
-- Editar / inativar: o dono ou um admin (o dono não pode passar a credencial a outra pessoa)
create policy acessos_alterar on public.acessos for update to authenticated
  using (public.bizin_e_admin() or dono_id = auth.uid())
  with check (public.bizin_e_admin() or dono_id = auth.uid());
create policy acessos_apagar on public.acessos for delete to authenticated
  using (public.bizin_e_admin() or dono_id = auth.uid());

-- 5. RLS das partilhas: só os admins atribuem; cada um vê as suas, o dono vê as da sua ------
drop policy if exists acessos_partilhas_ver on public.acessos_partilhas;
drop policy if exists acessos_partilhas_admin on public.acessos_partilhas;
create policy acessos_partilhas_ver on public.acessos_partilhas for select to authenticated
  using (public.bizin_e_admin() or user_id = auth.uid() or public.bizin_pode_editar_acesso(acesso_id::text));
create policy acessos_partilhas_admin on public.acessos_partilhas for all to authenticated
  using (public.bizin_e_admin())
  with check (public.bizin_e_admin());

drop policy if exists mfa_obrigatorio on public.acessos_partilhas;
create policy mfa_obrigatorio on public.acessos_partilhas as restrictive for all to authenticated
  using ((auth.jwt() ->> 'aal') = 'aal2')
  with check ((auth.jwt() ->> 'aal') = 'aal2');

grant select, insert, update, delete on public.acessos_partilhas to authenticated;

-- 6. Cofre: revelar exige poder ver; guardar exige poder editar ------------------------
create or replace function public.cofre_verificar(p_tabela text, p_id text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  existe boolean;
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'Sessão sem verificação em dois passos.' using errcode = '42501';
  end if;
  if p_tabela not in ('acessos', 'acessos_cliente') then
    raise exception 'Tabela não suportada.' using errcode = '22023';
  end if;
  execute format('select exists (select 1 from public.%I where id::text = $1)', p_tabela) into existe using p_id;
  if not existe then
    raise exception 'Registo não encontrado.' using errcode = 'P0002';
  end if;
  if p_tabela = 'acessos' and not public.bizin_pode_ver_acesso(p_id) then
    raise exception 'Sem permissão para esta credencial.' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.cofre_verificar(text, text) from public, anon, authenticated;

create or replace function public.cofre_guardar(p_tabela text, p_id text, p_valor text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.cofre_verificar(p_tabela, p_id);
  if p_tabela = 'acessos' and not public.bizin_pode_editar_acesso(p_id) then
    raise exception 'Só o dono da credencial ou um admin a pode alterar.' using errcode = '42501';
  end if;
  perform public.cofre_gravar_interno(p_tabela, p_id, p_valor);
end;
$$;
revoke all on function public.cofre_guardar(text, text, text) from public, anon;
grant execute on function public.cofre_guardar(text, text, text) to authenticated;

-- Confirmação
select
  (select count(*) from public.acessos) as credenciais,
  (select count(*) from public.acessos where dono_id is null) as sem_dono_so_admins,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'acessos') as regras_acessos;
