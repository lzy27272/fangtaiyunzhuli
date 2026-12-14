# 全店出租率预测

入口为门店总览的「全店出租率预测」和各门店的「出租率预测」。两处均按原后台门店授权读取。009 的美团试点继续保留。

## 数据与口径

- PMS 当前间夜除以物理总房量。每天北京时间 12 至 23 点，按本店近 28 日同一小时到午夜的净增间夜中位数回算，要求同 PMS、同房量且至少 3 个有效日。整点和收盘取 10 分钟以内最近的采样，午夜归属原营业日。可售和剩余物理房量共同限制增量。旧复盘的历史归档维持原值。
- 渠道使用独立试验 sfg-trial-20261215 的实际采样和当时生成的预测。正式日期为 2026-12-15 至 2027-01-11，11 点采基线，12 至 23 点预测，次日核验。12 月 14 日为预热。美团支付为剩余时段，携程订单为全天。两者不相加，也不叠加到 PMS。预热、无终值和未预测的时点不进入正式评分。
- 新接口只读。后台按当前门店和已启用渠道关联试验名单。独立试验未纳入的门店仍可读取有效的 PMS 数据。

## 原生部署

首次安装或变更导出程序时，在服务器以 root 执行以下命令。目录仅允许 API 服务组读取。导出服务以数据库只读事务提取 65 个自然日内的房量，试验文件由原采集账户投影为汇总字段。每 3 分钟原子替换，API 不需要数据库账号或浏览器目录权限。

```sh
set -eu
cd /opt/sifangguan-ota/current/infra/ota-standalone-server
install -d -m 0750 -o root -g sifangguan-ota /var/lib/sifangguan-ota-forecast
install -m 0755 scripts/export-store-forecasts.sh /usr/local/lib/sifangguan-ota/
install -m 0644 systemd/sifangguan-ota-forecast-export.service systemd/sifangguan-ota-forecast-export.timer /etc/systemd/system/
systemctl daemon-reload
systemctl start sifangguan-ota-forecast-export.service
systemctl enable --now sifangguan-ota-forecast-export.timer
systemctl is-active sifangguan-ota-forecast-export.timer
systemctl show sifangguan-ota-forecast-export.service -p Result
```

默认读取 /var/lib/sifangguan-ota-forecast。测试可用 OTA_STORE_FORECAST_ROOT 指向隔离的汇总目录。文件缺失时仍可单独读取有效的实时 PMS 数据。若回滚到未包含本功能的版本，可以停用 sifangguan-ota-forecast-export.timer，保留原渠道试验定时器和历史数据。
