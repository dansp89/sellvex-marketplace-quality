#!/usr/bin/env bash
# Roda k6/mistura.js e mede o banco no mesmo intervalo: WAL gerado,
# commits, rollbacks, conexões máximas, bloqueios em espera e as 10
# consultas que mais custaram (pg_stat_statements, zerado antes).
#
#   ./k6/mistura.sh <TAXA req/s> <DURACAO s>
#
# Local: lê a senha do contêiner sellvex-minimal-postgres-1 (nunca imprime).
# Em ambiente parecido com produção: exporte PGHOST/PGPORT/PGUSER/PGPASSWORD/
# PGDATABASE (do primário, não do PgBouncer) e COMMERCE/TRANSACTION/IDP, e
# rode o k6 de uma máquina fora do cluster com pelo menos 4 núcleos livres.
set -euo pipefail
TAXA=${1:-50}; DURACAO=${2:-60}
cd "$(dirname "$0")"
if [ -z "${PGPASSWORD:-}" ]; then
  PGPASSWORD=$(docker inspect sellvex-minimal-postgres-1 --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^POSTGRES_PASSWORD=//p')
  export PGPASSWORD PGHOST=127.0.0.1 PGPORT=55432 PGUSER=sellvex PGDATABASE=sellvex
fi
q() { psql -XAtq -c "$1"; }
mkdir -p .tmp
OUT=.tmp/mistura-$TAXA-$(date +%s)
q "select pg_stat_statements_reset()" >/dev/null 2>&1 || true
L0=$(q "select pg_current_wal_lsn()")
read C0 R0 <<<"$(q "select xact_commit, xact_rollback from pg_stat_database where datname=current_database()" | tr '|' ' ')"
( maxc=0; maxw=0; while [ ! -f "$OUT.fim" ]; do
    read c w <<<"$(q "select count(*), count(*) filter (where wait_event_type='Lock') from pg_stat_activity where datname=current_database()" | tr '|' ' ')"
    [ "$c" -gt "$maxc" ] && maxc=$c; [ "$w" -gt "$maxw" ] && maxw=$w; echo "$maxc $maxw" > "$OUT.amostra"; sleep 1; done ) &
T0=$(date +%s)
SO=${SO:-} TAXA=$TAXA DURACAO=$DURACAO SAIDA="$OUT.json" k6 run -q mistura.js || true
T1=$(date +%s); touch "$OUT.fim"; sleep 1.5
read C1 R1 <<<"$(q "select xact_commit, xact_rollback from pg_stat_database where datname=current_database()" | tr '|' ' ')"
WAL=$(q "select pg_current_wal_lsn() - '$L0'::pg_lsn")
S=$((T1-T0)); read MAXC MAXW < "$OUT.amostra"
echo "== banco ($S s): commits/s=$(( (C1-C0)/S )) rollbacks/s=$(( (R1-R0)/S )) WAL=$(( WAL/S/1024 )) KiB/s conexões_max=$MAXC esperando_lock_max=$MAXW"
q "select calls||' | '||round(mean_exec_time::numeric,2)||' ms | '||left(regexp_replace(query,'\s+',' ','g'),110) from pg_stat_statements order by total_exec_time desc limit 10"
bun -e "
const d=JSON.parse(require('fs').readFileSync('$OUT.json','utf8')).metrics
const f=(m)=>m?['med','p(95)','p(99)'].map(k=>(m.values[k]??0).toFixed(1)).join(' / '):'-'
console.log('== k6: req/s', d.http_reqs.values.rate.toFixed(1), 'erro', (100*d.http_req_failed.values.rate).toFixed(2)+'%', 'descartadas', d.dropped_iterations?.values.count??0)
console.log('total p50/p95/p99 ms:', f(d.http_req_duration))
for (const s of ['vitrine','produto','busca','carrinho','painel','checkout']) console.log(s.padEnd(9), f(d['http_req_duration{scenario:'+s+'}']))
"
