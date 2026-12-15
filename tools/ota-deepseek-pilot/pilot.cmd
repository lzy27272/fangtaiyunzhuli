@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
set "dest=ubuntu@43.136.184.38"
set "opts=-i "%USERPROFILE%\.ssh\sifangguan_tencent_ota_ed25519" -o BatchMode=yes -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=%USERPROFILE%\.ssh\known_hosts" -o GlobalKnownHostsFile=none -o UpdateHostKeys=no -o ConnectTimeout=18"
set "client=%SystemRoot%\System32\OpenSSH"
if not exist "%client%\ssh.exe" goto error
if not exist "%USERPROFILE%\.ssh\sifangguan_tencent_ota_ed25519" goto error
echo 四方馆 DeepSeek 三店运营试点
echo 1. 配置和启用独立试点
echo 2. 查看试点状态和最近投递回执
echo 3. 停止独立试点，保留配置与记录
echo 4. 退出
choice /C 1234 /N /M "请选择 [1-4] "
if errorlevel 4 exit /b 0
if errorlevel 3 goto stop
if errorlevel 2 goto status
if not errorlevel 1 exit /b 1
set "stage=/tmp/sfg-pilot-%RANDOM%-%RANDOM%-%RANDOM%-%RANDOM%"
set "files=activate.sh runner.mjs analysis.mjs deepseek.mjs enroll.mjs sfg-deepseek-pilot.timer sfg-deepseek-pilot.service"
set "sender=..\uat\wecom\src\wecom-group-robot.mjs"
for %%F in (%files% %sender%) do if not exist "%%F" goto error
"%client%\ssh.exe" %opts% %dest% "umask 077; mkdir -m 700 -- %stage%" || goto error
"%client%\scp.exe" %opts% %files% "%sender%" %dest%:%stage%/ || goto cleanupError
"%client%\ssh.exe" -t %opts% %dest% "cd %stage% && sudo -n /bin/bash ./activate.sh"
set "rc=%ERRORLEVEL%"
goto clean
:cleanupError
set "rc=1"
:clean
"%client%\ssh.exe" %opts% %dest% "cd %stage% && rm -f -- %files% wecom-group-robot.mjs && cd /tmp && rmdir -- %stage%"
if not "%rc%"=="0" goto error
goto done
:status
"%client%\ssh.exe" %opts% %dest% "systemctl show sfg-deepseek-pilot.timer -p ActiveState -p NextElapseUSecRealtime; sudo -n journalctl -n 15 -u sfg-deepseek-pilot.service --no-pager --output=cat"
goto done
:stop
choice /C YN /M "确认停止三店独立试点"
if errorlevel 2 exit /b 0
"%client%\ssh.exe" %opts% %dest% "sudo -n systemctl disable --now sfg-deepseek-pilot.timer && sudo -n systemctl stop sfg-deepseek-pilot.service && systemctl show sfg-deepseek-pilot.timer -p ActiveState" || goto error
goto done
:error
echo 操作未完成或连接中断。请先用选项 2 核对状态。请勿在聊天中发送密钥或机器人地址。
pause
exit /b 1
:done
pause
