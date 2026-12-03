-- Flux (Money Flow) no Supabase: mesmas tabelas do Postgres do PC + funções atômicas usadas pela API na Vercel.
-- Só o servidor (chave secreta) acessa: RLS ligado em tudo e nenhuma política para anon/authenticated.

-- ============================== tabelas originais ==============================
do $$ begin
  create type public.frequency as enum ('MONTHLY', 'WEEKLY', 'ANNUAL');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.operation as enum ('EXPENSE', 'INCOME', 'TRANSFER');
exception when duplicate_object then null; end $$;

create table if not exists public.owner (
  owner_id serial primary key,
  name varchar(255) not null,
  password_hash char(60) not null,
  email varchar(255) not null constraint owner_email_key unique,
  telegram_chat_id bigint constraint owner_telegram_chat_id_key unique,
  invite_expiration timestamp,
  password_reset_code_hash varchar(64),
  password_reset_expiration timestamp
);

create table if not exists public.account (
  account_id serial primary key,
  owner_id int not null references public.owner(owner_id),
  description varchar(255) not null,
  balance numeric not null
);

create table if not exists public.category (
  category_id serial primary key,
  description varchar(255) not null
);

create table if not exists public.recurring_payment (
  recurring_payment_id serial primary key,
  owner_id int not null references public.owner(owner_id),
  account_id int not null references public.account(account_id),
  category_id int not null references public.category(category_id),
  description varchar(255) not null,
  is_active boolean not null,
  recurring_start_date date not null,
  recurring_end_date date,
  amount numeric not null,
  frequency public.frequency not null
);

create table if not exists public.transactions (
  transactions_id serial primary key,
  owner_id int not null references public.owner(owner_id),
  account_id int not null references public.account(account_id),
  category_id int not null references public.category(category_id),
  recurring_payment_id int references public.recurring_payment(recurring_payment_id),
  description varchar(255) not null,
  "timestamp" date not null,
  amount numeric not null,
  operation_type public.operation not null,
  import_source varchar(80),
  import_key char(64)
);
create unique index if not exists ux_transactions_import_key on public.transactions (import_key) where import_key is not null;
create index if not exists transactions_data_idx on public.transactions ("timestamp");

create table if not exists public.app_setting (
  owner_id int not null,
  setting_key varchar(64) not null,
  setting_value text not null,
  primary key (owner_id, setting_key)
);

create table if not exists public.chat_message (
  id bigserial primary key,
  conversation bigint not null,
  role varchar(10) not null,
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists chat_message_conv_idx on public.chat_message (conversation, id);

-- ============================== novas (antes ficavam no Redis/memória) ==============================
-- cache, contadores de tentativas, bloqueios, escolhas pendentes do Telegram e memória curta do assistente
create table if not exists public.flux_kv (
  chave text primary key,
  valor text not null,
  expira timestamptz
);
create table if not exists public.flux_evento_seguranca (
  id bigserial primary key,
  quando timestamptz not null default now(),
  tipo text not null,
  ip text not null,
  detalhe text not null
);

alter table public.owner enable row level security;
alter table public.account enable row level security;
alter table public.category enable row level security;
alter table public.recurring_payment enable row level security;
alter table public.transactions enable row level security;
alter table public.app_setting enable row level security;
alter table public.chat_message enable row level security;
alter table public.flux_kv enable row level security;
alter table public.flux_evento_seguranca enable row level security;

-- ============================== leitura ==============================
-- Lançamentos com nomes de categoria e conta (a API filtra VR, tipos etc. em código, como o backend Java fazia).
create or replace function public.flux_ledger(p_inicio date, p_fim date, p_conta int default null)
returns table (id int, description text, amount numeric, date date, category_description text,
               operation_type text, account_description text, account_id int, recorrente boolean, import_source text)
language sql stable security definer set search_path = public as $$
  select t.transactions_id, t.description::text, t.amount, t."timestamp", c.description::text, t.operation_type::text,
         a.description::text, t.account_id, t.recurring_payment_id is not null, t.import_source::text
  from transactions t
  join category c on c.category_id = t.category_id
  join account a on a.account_id = t.account_id
  where t."timestamp" between p_inicio and p_fim and (p_conta is null or t.account_id = p_conta)
  order by t."timestamp", t.transactions_id
$$;

-- Última categoria usada num estabelecimento (atalho do Apple Pay aprende com o histórico).
create or replace function public.flux_ultima_categoria(p_like text)
returns text language sql stable security definer set search_path = public as $$
  select c.description::text from transactions t join category c on c.category_id = t.category_id
  where t.operation_type = 'EXPENSE' and lower(t.description) like p_like
  order by t.transactions_id desc limit 1
$$;

-- Conversas do assistente (mais recente primeiro), com a primeira pergunta como título.
create or replace function public.flux_conversas()
returns table (id bigint, titulo text, atualizada timestamptz, mensagens bigint)
language sql stable security definer set search_path = public as $$
  select m.conversation,
         (select f.content from chat_message f where f.conversation = m.conversation and f.role = 'user' order by f.id limit 1),
         max(m.created_at), count(*)
  from chat_message m group by m.conversation order by max(m.created_at) desc limit 60
$$;

-- ============================== escrita atômica ==============================
-- Lança gasto/entrada e ajusta o saldo da conta na mesma transação. Devolve {id, saldo}.
create or replace function public.flux_lancar(p_conta int, p_categoria int, p_descricao text, p_data date, p_valor numeric,
                                              p_tipo text, p_origem text default null, p_chave text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id int; v_saldo numeric;
begin
  if p_valor is null or p_valor <= 0 then raise exception 'valor inválido'; end if;
  insert into transactions (owner_id, account_id, category_id, description, "timestamp", amount, operation_type, import_source, import_key)
  values (1, p_conta, p_categoria, left(p_descricao, 255), p_data, p_valor, p_tipo::operation, p_origem, p_chave)
  returning transactions_id into v_id;
  update account set balance = balance + case when p_tipo = 'INCOME' then p_valor when p_tipo = 'EXPENSE' then -p_valor else 0 end
  where account_id = p_conta returning balance into v_saldo;
  if v_saldo is null then raise exception 'conta inexistente'; end if;
  return jsonb_build_object('id', v_id, 'saldo', v_saldo);
end $$;

-- Apaga um lançamento e devolve o valor ao saldo (gasto volta, entrada sai). Transferência não mexe no saldo aqui.
create or replace function public.flux_apagar(p_id int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r transactions%rowtype;
begin
  select * into r from transactions where transactions_id = p_id for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if r.operation_type = 'EXPENSE' then update account set balance = balance + r.amount where account_id = r.account_id;
  elsif r.operation_type = 'INCOME' then update account set balance = balance - r.amount where account_id = r.account_id;
  end if;
  delete from transactions where transactions_id = p_id;
  return jsonb_build_object('ok', true, 'descricao', r.description, 'valor', r.amount, 'tipo', r.operation_type::text,
                            'origem', r.import_source, 'conta', r.account_id);
end $$;

-- Transferência entre contas próprias: duas pernas TRANSFER (saiu/entrou) e os dois saldos.
create or replace function public.flux_transferir(p_de int, p_para int, p_valor numeric, p_data date,
                                                  p_desc_saida text, p_desc_entrada text, p_tag text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cat int; v_saida int; v_saldo_de numeric; v_saldo_para numeric;
begin
  if p_de = p_para then raise exception 'contas iguais'; end if;
  select category_id into v_cat from category where description = 'Transferência própria' limit 1;
  if v_cat is null then
    insert into category (description) values ('Transferência própria') returning category_id into v_cat;
  end if;
  insert into transactions (owner_id, account_id, category_id, description, "timestamp", amount, operation_type, import_source, import_key)
  values (1, p_de, v_cat, left(p_desc_saida, 250), p_data, p_valor, 'TRANSFER', 'transferencia', p_tag || '-o')
  returning transactions_id into v_saida;
  insert into transactions (owner_id, account_id, category_id, description, "timestamp", amount, operation_type, import_source, import_key)
  values (1, p_para, v_cat, left(p_desc_entrada, 250), p_data, p_valor, 'TRANSFER', 'transferencia', p_tag || '-i');
  update account set balance = balance - p_valor where account_id = p_de returning balance into v_saldo_de;
  update account set balance = balance + p_valor where account_id = p_para returning balance into v_saldo_para;
  if v_saldo_de is null or v_saldo_para is null then raise exception 'conta inexistente'; end if;
  return jsonb_build_object('id', v_saida, 'saldo_de', v_saldo_de, 'saldo_para', v_saldo_para);
end $$;

-- Desfaz as duas pernas de uma transferência feita pelo Flux. Falso se o id não for de uma.
create or replace function public.flux_desfazer_transferencia(p_id int)
returns boolean language plpgsql security definer set search_path = public as $$
declare k text; prefixo text; perna record;
begin
  select trim(import_key) into k from transactions where transactions_id = p_id and import_source = 'transferencia';
  if k is null then return false; end if;
  prefixo := left(k, length(k) - position('-' in reverse(k)));
  for perna in select transactions_id, account_id, amount, trim(import_key) as chave from transactions
               where import_source = 'transferencia' and trim(import_key) like prefixo || '-%' for update loop
    if perna.chave like '%-o' then update account set balance = balance + perna.amount where account_id = perna.account_id;
    else update account set balance = balance - perna.amount where account_id = perna.account_id; end if;
    delete from transactions where transactions_id = perna.transactions_id;
  end loop;
  return true;
end $$;

-- ============================== cache e contadores (substitui o Redis) ==============================
create or replace function public.flux_incr(p_chave text, p_ttl int)
returns bigint language sql security definer set search_path = public as $$
  insert into flux_kv (chave, valor, expira) values (p_chave, '1', now() + make_interval(secs => p_ttl))
  on conflict (chave) do update set
    valor = case when flux_kv.expira is not null and flux_kv.expira < now() then '1' else (flux_kv.valor::bigint + 1)::text end,
    expira = case when flux_kv.expira is not null and flux_kv.expira < now() then now() + make_interval(secs => p_ttl) else flux_kv.expira end
  returning valor::bigint
$$;
create or replace function public.flux_kv_ler(p_chave text)
returns text language sql stable security definer set search_path = public as $$
  select valor from flux_kv where chave = p_chave and (expira is null or expira > now())
$$;
create or replace function public.flux_kv_gravar(p_chave text, p_valor text, p_ttl int default null)
returns void language sql security definer set search_path = public as $$
  insert into flux_kv (chave, valor, expira)
  values (p_chave, p_valor, case when p_ttl is null then null else now() + make_interval(secs => p_ttl) end)
  on conflict (chave) do update set valor = excluded.valor, expira = excluded.expira
$$;
create or replace function public.flux_kv_apagar(p_prefixo text)
returns void language sql security definer set search_path = public as $$
  delete from flux_kv where chave = p_prefixo or chave like p_prefixo || '%'
$$;
create or replace function public.flux_evento(p_tipo text, p_ip text, p_detalhe text)
returns void language sql security definer set search_path = public as $$
  insert into flux_evento_seguranca (tipo, ip, detalhe) values (p_tipo, left(p_ip, 80), left(p_detalhe, 500));
  delete from flux_evento_seguranca where id not in (select id from flux_evento_seguranca order by id desc limit 100);
$$;

-- só o servidor executa
do $$ declare f text; begin
  foreach f in array array[
    'flux_ledger(date,date,integer)', 'flux_ultima_categoria(text)', 'flux_conversas()',
    'flux_lancar(integer,integer,text,date,numeric,text,text,text)', 'flux_apagar(integer)',
    'flux_transferir(integer,integer,numeric,date,text,text,text)', 'flux_desfazer_transferencia(integer)',
    'flux_incr(text,integer)', 'flux_kv_ler(text)', 'flux_kv_gravar(text,text,integer)', 'flux_kv_apagar(text)',
    'flux_evento(text,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
