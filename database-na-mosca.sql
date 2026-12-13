begin;

create schema if not exists mosca_private;
grant usage on schema mosca_private to anon, authenticated;

create function mosca_private.header(nome text) returns text
language sql stable set search_path = ''
as $$ select current_setting('request.headers', true)::jsonb ->> nome $$;

create table public.mosca_salas (
  codigo text primary key check (codigo ~ '^[A-Z]{8}$'),
  estado jsonb not null check (jsonb_typeof(estado) = 'object'),
  atualizado_em timestamptz not null default now()
);
create table public.mosca_jogadores (
  sala text not null references public.mosca_salas(codigo) on delete cascade,
  id text not null,
  nome text not null check (char_length(nome) between 1 and 16),
  ativo boolean not null default true,
  entrou_em timestamptz not null default now(),
  chave text not null default mosca_private.header('x-mosca-chave')
    check (chave ~ '^[0-9a-f-]{36}$'),
  primary key (sala, id)
);
create table public.mosca_palpites (
  sala text not null,
  rodada integer not null check (rodada > 0),
  jogador text not null,
  chute numeric,
  aposta numeric,
  atualizado_em timestamptz not null default now(),
  primary key (sala, rodada, jogador),
  foreign key (sala, jogador) references public.mosca_jogadores(sala, id) on delete cascade
);
create index mosca_palpites_jogador_idx on public.mosca_palpites(sala, jogador);

create function mosca_private.eh_jogador(sala_alvo text, jogador_alvo text) returns boolean
language sql stable security definer set search_path = ''
as $$
select sala_alvo = mosca_private.header('x-mosca-sala') and exists (
  select 1 from public.mosca_jogadores j
  where j.sala = sala_alvo and j.id = jogador_alvo
    and j.chave = mosca_private.header('x-mosca-chave')
)
$$;

create function mosca_private.pode_assumir(sala_alvo text, host_atual text) returns boolean
language sql stable security definer set search_path = ''
as $$
select sala_alvo = mosca_private.header('x-mosca-sala')
  and not exists (select 1 from public.mosca_jogadores j where j.sala = sala_alvo and j.id = host_atual and j.ativo)
  and exists (select 1 from public.mosca_jogadores j where j.sala = sala_alvo and j.ativo and j.chave = mosca_private.header('x-mosca-chave'))
$$;

create function mosca_private.eh_host(sala_alvo text) returns boolean
language sql stable security definer set search_path = ''
as $$
select exists (
  select 1 from public.mosca_salas s
  where s.codigo = sala_alvo and mosca_private.eh_jogador(s.codigo, s.estado->>'host')
)
$$;

revoke all on all functions in schema mosca_private from public;
grant execute on all functions in schema mosca_private to anon, authenticated;
revoke all on public.mosca_salas, public.mosca_jogadores, public.mosca_palpites from public, anon, authenticated;

grant select, insert, update on public.mosca_salas to anon, authenticated;
grant select (sala, id, nome, ativo, entrou_em), insert (sala, id, nome, ativo), update (sala, id, nome, ativo)
  on public.mosca_jogadores to anon, authenticated;
grant select, insert, update on public.mosca_palpites to anon, authenticated;

alter table public.mosca_salas enable row level security;
alter table public.mosca_jogadores enable row level security;
alter table public.mosca_palpites enable row level security;

create policy room_read on public.mosca_salas for select to anon, authenticated
using (codigo = (select mosca_private.header('x-mosca-sala')));
create policy room_create on public.mosca_salas for insert to anon, authenticated
with check (codigo = (select mosca_private.header('x-mosca-sala')) and estado->>'host' = (select mosca_private.header('x-mosca-jogador')));
create policy room_update on public.mosca_salas for update to anon, authenticated
using (mosca_private.eh_jogador(codigo, estado->>'host') or mosca_private.pode_assumir(codigo, estado->>'host'))
with check (mosca_private.eh_jogador(codigo, estado->>'host'));

create policy player_read on public.mosca_jogadores for select to anon, authenticated
using (sala = (select mosca_private.header('x-mosca-sala')));
create policy player_join on public.mosca_jogadores for insert to anon, authenticated
with check (sala = (select mosca_private.header('x-mosca-sala')) and id = (select mosca_private.header('x-mosca-jogador')));
create policy player_update on public.mosca_jogadores for update to anon, authenticated
using (mosca_private.eh_jogador(sala,id) or mosca_private.eh_host(sala))
with check (mosca_private.eh_jogador(sala,id) or mosca_private.eh_host(sala));

create policy guess_read on public.mosca_palpites for select to anon, authenticated
using (sala = (select mosca_private.header('x-mosca-sala')));
create policy guess_insert on public.mosca_palpites for insert to anon, authenticated
with check (mosca_private.eh_jogador(sala,jogador));
create policy guess_update on public.mosca_palpites for update to anon, authenticated
using (mosca_private.eh_jogador(sala,jogador))
with check (mosca_private.eh_jogador(sala,jogador));

commit;
