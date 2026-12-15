#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077
ulimit -c 0
[[ $EUID == 0 && -t 0 && -t 1 ]] || { echo '需要交互式配置窗口。'; exit 1; }
node=/opt/sifangguan-ota/runtime/node/bin/node
name=sfg-deepseek-pilot
app=/opt/$name
etc=/etc/$name
units=/etc/systemd/system
user=sifangguan-ota
exec 9>/run/sfg-deepseek-pilot.lock
flock -n 9 || { echo '已有试点配置正在进行。'; exit 1; }
for p in "$app" "$etc" "$units/$name.timer" "$units/$name.service" "/var/lib/$name"; do
  if [[ -e "$p" || -L "$p" ]]; then echo '已存在试点文件，保留原状并退出。'; exit 1; fi
done
[[ -x $node ]] && systemctl is-active --quiet sifangguan-joint-pilot.timer || {
  echo '原有三店采集试点当前不可用，未启用投递。'; exit 1; }
systemd-analyze calendar '*-*-* 09,11,13,15,17,19,21:08,25:00 Asia/Shanghai' >/dev/null
# Keep credentials only in memory until successful verification.
tmp=$(mktemp -d /run/sfg-check.XXXXXXXX)
cleanup(){
  unset k u code
  rm -f -- "$tmp/begin" "$tmp/final"
  rmdir "$tmp"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
printf '%s\n' '四方馆 · 独立运营测试群试行' \
 '仅 002、009、010。每两小时按店生成简报，北京时间 09 点至 21 点，连续 14 天。' \
 '验证将向 DeepSeek 发送一次虚构数据，并向指定机器人发送一条无经营数据的校验消息。' \
 '填入群内校验码后才会安装定时任务，按店传送脱敏汇总至 DeepSeek，可能产生 API 费用。' \
 '请确认是已建的独立测试群，严禁使用正式群机器人。'
read -r -p '同意上述试行请输入 TEST，其他输入退出 > ' ok
[[ "$ok" == TEST ]] || exit 1
# Staging is private. Copy only executable modules into a temporary read-only
# directory accessible to the unprivileged service user for the two probes.
probe=$(mktemp -d /run/sfg-probe.XXXXXXXX)
mods='enroll.mjs runner.mjs analysis.mjs deepseek.mjs wecom-group-robot.mjs'
clearprobe(){
  for file in $mods; do rm -f -- "$probe/$file"; done
  rmdir "$probe"
}
trap 'clearprobe; cleanup' EXIT
install -m 0644 $mods "$probe/"
chmod 0755 "$probe"
run_node(){
  (cd "$probe" && sudo -n -u "$user" -- "$node" "$probe/enroll.mjs" "$1")
}
(cd "$probe" && sudo -n -u "$user" -- "$node" --input-type=module -e \
  'import {directory,binding} from "./runner.mjs";binding();if(!directory().length)process.exit(1)') 2>/dev/null || {
  echo '无法核对试点范围或机器人清单，未配置。'; exit 1; }
read -r -s -p '粘贴 DeepSeek API Key 后按回车，输入不回显 > ' k
echo
read -r -s -p '粘贴测试群专属机器人 Webhook 后按回车，输入不回显 > ' u
echo
printf '%s\n%s\n' "$k" "$u" | run_node begin > "$tmp/begin"
unset k u
read -r -t 300 -s -p '请确认消息只到达独立测试群，输入群内六位校验码并回车启用 > ' code
echo
{ cat "$tmp/begin"; printf '\n%s\n' "$code"; } | run_node complete > "$tmp/final"
unset code
# Commit only new files. If a unit fails to validate, roll back this installation.
rollback(){
  systemctl disable --now "$name.timer" >/dev/null 2>&1 || true
  systemctl stop "$name.service" >/dev/null 2>&1 || true
  rm -f -- "$units/$name.timer" "$units/$name.service" "$etc/trial.json"
  for file in $mods; do rm -f -- "$app/$file"; done
  rmdir "$app" "$etc" 2>/dev/null || true
  systemctl daemon-reload || true
  echo '未成功启用，试点安装已撤回。'
}
trap 'rollback; clearprobe; cleanup' EXIT
mkdir -m 0755 "$app"
mkdir -m 0700 "$etc"
for file in $mods; do install -m 0644 "$probe/$file" "$app/"; done
install -m 0600 "$tmp/final" "$etc/trial.json"
install -m 0644 "$name.timer" "$name.service" "$units/"
systemd-analyze verify "$units/$name.timer" "$units/$name.service"
systemctl daemon-reload
systemctl enable --now "$name.timer"
systemctl is-active --quiet "$name.timer"
trap 'clearprobe; cleanup' EXIT
echo '模型与机器人已通过连通性验证。独立试点已启用，首次经营简报以实际投递记录为准。'
systemctl show "$name.timer" -p NextElapseUSecRealtime
