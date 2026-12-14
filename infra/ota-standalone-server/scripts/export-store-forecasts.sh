#!/usr/bin/env bash
# The web API has no database login, and cannot read private browser state.
set -euo pipefail
umask 077
cd /
out=/var/lib/sifangguan-ota-forecast
test -d "$out"
tmp=$(mktemp "$out/.hourly-pms.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
runuser -u postgres -- psql -X -qAt -d hotel_ai_os -v ON_ERROR_STOP=1 > "$tmp" <<'SQL'
BEGIN TRANSACTION READ ONLY;
SET LOCAL TIME ZONE 'Asia/Shanghai';
SET LOCAL statement_timeout='20s';
-- Only aligned time points, including the midnight close, never order rows.
SELECT json_build_object('asOf', now(), 'points', coalesce(json_agg(json_build_array(
 tenant_id,hotel_id,business_date,observed_at,source_system,completeness,
 effective_sellable_room_nights,sold_room_nights,available_rooms
) ORDER BY observed_at), '[]'::json))
FROM ota_analytics.hourly_operating_fact
WHERE business_date BETWEEN current_date - 64 AND current_date
 AND source_system IN ('LUOPAN_CLOUD','MEITUAN_BIEYANGHONG','YILIAN_CLOUD')
 AND completeness IN ('COMPLETE','PARTIAL')
 AND observed_at <= now() AND effective_sellable_room_nights > 0 AND sold_room_nights IS NOT NULL
 AND (observed_at::date=business_date OR
      (observed_at::date=business_date+1 AND observed_at::time<='00:10:00'));
COMMIT;
SQL
test -s "$tmp"
chown root:sifangguan-ota "$tmp"
chmod 0640 "$tmp"
mv -f -- "$tmp" "$out/forecast-pms.json"

# This fixed trial is optional and runs under its own account. Never copy its
# directory, profile identities, raw job logs or browser data to the API.
test -f /opt/sfg-trial-20261215/roster.json || exit 0
tmp=$(mktemp "$out/.hourly-channels.XXXXXXXX")
runuser -u sifangguan-ota-cloud -- /usr/bin/python3 -I - > "$tmp" <<'PY'
import datetime, json, stat
from pathlib import Path
trial = Path('/var/lib/sfg-trial-20261215')
def read(path, many=False, optional=False):
    if optional and not path.exists():
        return []
    meta = path.lstat()
    if not stat.S_ISREG(meta.st_mode) or meta.st_size > 32 * 1024**2:
        raise ValueError('bad aggregate file')
    with path.open() as stream:
        if many:
            return [json.loads(line) for line in stream if line.endswith('\n') and line.strip()]
        return json.load(stream)
def project(obj, fields):
    return {field: obj.get(field) for field in fields.split()}
def slim(row):
    value = project(row, 'key platform code date hour observedAt issuedAt uv exp paid peer rank price peerPrice warmup estimatedDailyOrders')
    value.update(project(row.get('forecast') or {}, 'combined orders n'))
    value.update(project(row.get('weather') or {}, 'temp mm'))
    return value
roster = read(Path('/opt/sfg-trial-20261215/roster.json'))
report = read(trial/'summary.json')
out = dict(asOf=datetime.datetime.now(datetime.timezone.utc).isoformat(),
           roster=[project(r,'key code platform') for r in roster],
           rows=[slim(r) for r in read(trial/'rows.jsonl', many=True, optional=True)],
           closes=[project(r,'key platform code date finalUv finalOrders finalPaid verifiedAt')
                   for r in read(trial/'closes.jsonl', many=True, optional=True)],
           scores=[])
def metrics(g, slot):
    return g['uv'][slot]['models']['combined']
for group in report['groups']:
    orders = group.get('orders')
    score = dict(code=group['code'], platform=group['platform'],
                 **project(group['coverage'], 'expected captured'),
                 **project(metrics(group, 'all'), 'n score hitPct mae'))
    score['eveningScore'] = metrics(group, 'evening')['score']
    score['orderScore'] = (orders['all']['models']['orders']['score'] if orders
                           else report.get('ctripDailyOrders',{}).get(group['code'],{}).get('score'))
    out['scores'].append(score)
json.dump(out, __import__('sys').stdout, allow_nan=False, separators=(',', ':'))
PY
test -s "$tmp"
chown root:sifangguan-ota "$tmp"
chmod 0640 "$tmp"
mv -f -- "$tmp" "$out/forecast-channels.json"
