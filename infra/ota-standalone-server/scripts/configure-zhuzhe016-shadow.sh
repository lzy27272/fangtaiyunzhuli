#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

if [[ ${EUID} -ne 0 ]]; then
  echo 'RUN_AS_ROOT_REQUIRED' >&2
  exit 2
fi

release=/opt/sifangguan-ota/current
asset_root="${release}/infra/ota-standalone-server"
unit=sifangguan-zhuzhe016-shadow.service
timer=sifangguan-zhuzhe016-shadow.timer
unit_target="/etc/systemd/system/${unit}"
timer_target="/etc/systemd/system/${timer}"
profile=/var/lib/sifangguan-ota/zhuzhe-016-browser
status=/var/lib/sifangguan-ota/zhuzhe-016-shadow-status.json
mode=${1:-install}

assert_private_directory() {
  local path=$1
  if [[ ! -d ${path} || -L ${path} \
    || $(stat -c '%U:%G:%a' -- "${path}") != 'sifangguan-ota:sifangguan-ota:700' ]]; then
    echo 'ZHUZHE_PRIVATE_DIRECTORY_UNSAFE' >&2
    return 1
  fi
}

verify_status() {
  local started_at=$1
  /opt/sifangguan-ota/runtime/node/bin/node - \
    "${status}" "${started_at}" "$(id -u sifangguan-ota)" <<'NODE'
const fs = require('node:fs')
const [path, startedAt, serviceUid] = process.argv.slice(2)
const fail = code => { process.stderr.write(`${code}\n`); process.exit(1) }
let data
try {
  const stat = fs.lstatSync(path)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== Number(serviceUid)
    || (stat.mode & 0o077) !== 0 || stat.size > 32 * 1024) {
    fail('ZHUZHE_STATUS_FILE_UNSAFE')
  }
  data = JSON.parse(fs.readFileSync(path, 'utf8'))
} catch { fail('ZHUZHE_STATUS_FILE_MISSING_OR_INVALID') }
if (data.schemaVersion !== 1 || data.hotelCode !== '016'
  || data.vendorHotelCode !== '8061028') fail('ZHUZHE_STATUS_SCOPE_MISMATCH')
const started = Date.parse(startedAt)
const updated = Date.parse(data.updatedAt)
if (!Number.isFinite(updated) || updated < started - 1000
  || updated > Date.now() + 60000) fail('ZHUZHE_STATUS_NOT_FRESH')
const sections = ['roomstate', 'orders', 'businessDaily', 'nightAudit']
const fresh = sections.filter(key => Date.parse(data[key]?.observedAt) >= started - 1000)
if (fresh.length === 0) fail('ZHUZHE_SHADOW_ALL_SECTIONS_FAILED')
process.stdout.write(`ZHUZHE_SHADOW_STATUS_UPDATED sections=${fresh.join(',')}\n`)
NODE
}

verify_units() {
  systemctl is-enabled --quiet "${timer}"
  systemctl is-active --quiet "${timer}"
  systemd-analyze verify "${unit_target}" "${timer_target}"
}

restore_from_current_release() {
  # Called after deploy-native has switched /current back to the previous release.
  systemctl stop "${timer}" "${unit}" 2>/dev/null || true
  systemctl disable "${timer}" 2>/dev/null || true
  if [[ -f ${asset_root}/systemd/${unit} && -f ${asset_root}/systemd/${timer} ]]; then
    install -m 0644 -o root -g root "${asset_root}/systemd/${unit}" "${unit_target}"
    install -m 0644 -o root -g root "${asset_root}/systemd/${timer}" "${timer_target}"
    systemctl daemon-reload
    systemd-analyze verify "${unit_target}" "${timer_target}"
    systemctl enable --now "${timer}"
    systemctl is-active --quiet "${timer}"
    echo 'ZHUZHE_SHADOW_TIMER_RESTORED'
  else
    rm -f -- "${unit_target}" "${timer_target}"
    systemctl daemon-reload
    systemctl reset-failed "${unit}" 2>/dev/null || true
    echo 'ZHUZHE_SHADOW_TIMER_REMOVED'
  fi
}

case ${mode} in
  rollback)
    restore_from_current_release
    exit 0
    ;;
  verify)
    verify_units
    verify_status "$(date -u -d '75 minutes ago' +'%Y-%m-%dT%H:%M:%SZ')"
    echo 'ZHUZHE_SHADOW_TIMER_HEALTHY'
    exit 0
    ;;
  install) ;;
  *) echo 'ZHUZHE_SHADOW_MODE_INVALID' >&2; exit 2 ;;
esac

for executable in \
  /usr/bin/google-chrome /usr/bin/Xvfb /usr/bin/xvfb-run \
  /usr/bin/xauth /usr/bin/flock /opt/sifangguan-ota/runtime/node/bin/node; do
  test -x "${executable}" || { echo 'ZHUZHE_SHADOW_RUNTIME_MISSING' >&2; exit 1; }
done
test -d /opt/sifangguan-ota/runtime/playwright/node_modules/playwright \
  || { echo 'ZHUZHE_SHADOW_PLAYWRIGHT_MISSING' >&2; exit 1; }
test -f "${release}/tools/uat/zhuzhe-016-shadow-refresh.mjs" \
  || { echo 'ZHUZHE_SHADOW_RUNNER_MISSING' >&2; exit 1; }
test -f "${asset_root}/systemd/${unit}" && test -f "${asset_root}/systemd/${timer}"
id sifangguan-ota >/dev/null
assert_private_directory /var/lib/sifangguan-ota
if [[ -e ${profile} || -L ${profile} ]]; then
  assert_private_directory "${profile}"
else
  install -d -m 0700 -o sifangguan-ota -g sifangguan-ota "${profile}"
fi

backup_dir=$(mktemp -d /etc/systemd/system/.zhuzhe016-shadow.XXXXXXXX)
had_unit=false
had_timer=false
timer_was_enabled=false
timer_was_active=false
if [[ -f ${unit_target} ]]; then
  cp -p -- "${unit_target}" "${backup_dir}/${unit}"
  had_unit=true
fi
if [[ -f ${timer_target} ]]; then
  cp -p -- "${timer_target}" "${backup_dir}/${timer}"
  had_timer=true
fi
if systemctl is-enabled --quiet "${timer}" 2>/dev/null; then timer_was_enabled=true; fi
if systemctl is-active --quiet "${timer}" 2>/dev/null; then timer_was_active=true; fi

restore_on_error() {
  local code=$?
  trap - ERR
  set +e
  systemctl stop "${timer}" "${unit}" >/dev/null 2>&1
  systemctl disable "${timer}" >/dev/null 2>&1
  if [[ ${had_unit} == true ]]; then
    install -m 0644 -o root -g root "${backup_dir}/${unit}" "${unit_target}"
  else
    rm -f -- "${unit_target}"
  fi
  if [[ ${had_timer} == true ]]; then
    install -m 0644 -o root -g root "${backup_dir}/${timer}" "${timer_target}"
  else
    rm -f -- "${timer_target}"
  fi
  systemctl daemon-reload
  if [[ ${timer_was_enabled} == true ]]; then systemctl enable "${timer}" >/dev/null 2>&1; fi
  if [[ ${timer_was_active} == true ]]; then systemctl start "${timer}" >/dev/null 2>&1; fi
  rm -rf -- "${backup_dir}"
  echo 'ZHUZHE_SHADOW_INSTALL_ROLLED_BACK' >&2
  exit "${code}"
}
trap restore_on_error ERR

systemctl stop "${timer}" 2>/dev/null || true
install -m 0644 -o root -g root "${asset_root}/systemd/${unit}" "${unit_target}"
install -m 0644 -o root -g root "${asset_root}/systemd/${timer}" "${timer_target}"
systemd-analyze verify "${unit_target}" "${timer_target}"
systemctl daemon-reload
started_at=$(date -u +'%Y-%m-%dT%H:%M:%SZ')
systemctl start "${unit}"
verify_status "${started_at}"
systemctl enable --now "${timer}"
verify_units
trap - ERR
rm -rf -- "${backup_dir}"
echo 'ZHUZHE_SHADOW_TIMER_CONFIGURED'
