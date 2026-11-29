-- Remove tudo o que o semeador de carga e os cenários k6 criaram, lendo só
-- o registro carga.lojas. Nada fora dele é tocado.
--
-- inventory.movements, audit.events, o ledger e os históricos de pedido,
-- checkout, entrega e notificação são append-only por gatilho; dentro desta transação só esses gatilhos são desligados (DDL
-- transacional: falhou, volta tudo). As chaves estrangeiras continuam
-- valendo; por isso as tabelas são apagadas em passadas repetidas, cada
-- uma num savepoint, até nenhuma avançar — a ordem dos filhos sai sozinha.
-- As linhas que os cenários de checkout gravaram (carrinhos, checkouts,
-- pedidos, pagamentos, reservas, ledger, auditoria) saem pelo store_id.
begin;
alter table inventory.movements disable trigger tr_movements__append_only;
alter table audit.events disable trigger user;
alter table webhooks.delivery_attempts disable trigger tg_delivery_attempts__append_only;
alter table jobs.job_attempts disable trigger tg_job_attempts__append_only;
alter table checkout.session_steps disable trigger tr_session_steps__append_only;
alter table ledger.journal_entries disable trigger tg_journal_entries__append_only;
alter table ledger.journal_transactions disable trigger tg_journal_transactions__append_only;
alter table notifications.attempts disable trigger trg_attempts__append_only;
alter table orders.status_history disable trigger tr_status_history__append_only;
alter table orders.fulfillment_history disable trigger tr_fulfillment_history__append_only;
alter table shipping.tracking_events disable trigger trg_tracking_events__append_only;
alter table returns.history disable trigger trg_history__append_only;
alter table dispatch.custody_events disable trigger trg_custody_events__append_only;
alter table reconciliation.case_observations disable trigger tg_case_observations__append_only;

create temp table alvo on commit drop as select store_id, organization_id, account_id from carga.lojas;
create index on alvo (store_id);
analyze alvo;
-- Tabelas filhas sem store_id (itens, tentativas, históricos) saem pelo
-- pai: o catálogo do Postgres diz quais são, então uma tabela nova entra
-- sem editar este arquivo.
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass as child, a.attname as col, c.confrelid::regclass as parent, pa.attname as pcol
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = c.confkey[1]
     where c.contype = 'f' and array_length(c.conkey, 1) = 1
       and exists (select 1 from pg_attribute x where x.attrelid = c.confrelid and x.attname = 'store_id' and not x.attisdropped)
       and not exists (select 1 from pg_attribute x where x.attrelid = c.conrelid and x.attname = 'store_id' and not x.attisdropped)
  loop
    execute format('delete from %s ch using %s p, alvo where ch.%I = p.%I and p.store_id = alvo.store_id', r.child, r.parent, r.col, r.pcol);
  end loop;
end $$;

do $$
declare
    r record;
    pend text[] := '{}';
    falhas integer;
    ultimo text;
begin
    -- toda tabela base (não partição) com coluna store_id, exceto stores.stores
    for r in
        select n.nspname as s, c.relname as t
        from pg_attribute a
        join pg_class c on c.oid = a.attrelid
        join pg_namespace n on n.oid = c.relnamespace
        where a.attname = 'store_id' and not a.attisdropped
          and c.relkind in ('r', 'p') and not c.relispartition
          and n.nspname not in ('carga', 'pg_catalog', 'information_schema') and n.nspname !~ '^pg_(temp|toast)'
          and not (n.nspname = 'stores' and c.relname = 'stores')
    loop
        pend := pend || format('%I.%I', r.s, r.t);
    end loop;
    for passada in 1..20 loop
        falhas := 0;
        for i in 1..coalesce(array_length(pend, 1), 0) loop
            begin
                execute format('delete from %s x using alvo where x.store_id = alvo.store_id', pend[i]);
            exception when foreign_key_violation then
                falhas := falhas + 1;
                ultimo := pend[i] || ': ' || sqlerrm;
            end;
        end loop;
        exit when falhas = 0;
    end loop;
    if falhas > 0 then raise exception 'remoção travada por chave estrangeira: %', ultimo; end if;
end $$;

delete from identity.memberships m using alvo where m.store_id = alvo.store_id;
delete from stores.stores s using alvo where s.id = alvo.store_id;
delete from organizations.accounts a using alvo where a.id = alvo.account_id;
delete from organizations.organizations o using alvo where o.id = alvo.organization_id;

alter table inventory.movements enable trigger tr_movements__append_only;
alter table audit.events enable trigger user;
alter table webhooks.delivery_attempts enable trigger tg_delivery_attempts__append_only;
alter table jobs.job_attempts enable trigger tg_job_attempts__append_only;
alter table checkout.session_steps enable trigger tr_session_steps__append_only;
alter table ledger.journal_entries enable trigger tg_journal_entries__append_only;
alter table ledger.journal_transactions enable trigger tg_journal_transactions__append_only;
alter table notifications.attempts enable trigger trg_attempts__append_only;
alter table orders.status_history enable trigger tr_status_history__append_only;
alter table orders.fulfillment_history enable trigger tr_fulfillment_history__append_only;
alter table shipping.tracking_events enable trigger trg_tracking_events__append_only;
alter table returns.history enable trigger trg_history__append_only;
alter table dispatch.custody_events enable trigger trg_custody_events__append_only;
alter table reconciliation.case_observations enable trigger tg_case_observations__append_only;
drop schema carga cascade;
commit;
