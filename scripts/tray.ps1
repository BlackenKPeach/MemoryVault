param([Parameter(Mandatory=$true)][string]$RuntimeDirectory)
$ErrorActionPreference = 'Stop'
$mutexDigest = [BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes($RuntimeDirectory))).Replace('-', '')
$createdNew = $false
$trayMutex = New-Object System.Threading.Mutex($true, ('Local\MemoryVaultTray_' + $mutexDigest), [ref]$createdNew)
if (-not $createdNew) { $trayMutex.Dispose(); exit 0 }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$pidFile = Join-Path $RuntimeDirectory 'tray.pid'
Set-Content -LiteralPath $pidFile -Value $PID -Encoding ascii
$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = [System.Drawing.SystemIcons]::Information
$notify.Text = '记忆库 · 后台运行'
$notify.Visible = $true
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$openItem = $menu.Items.Add('打开记忆库')
$pauseItem = $menu.Items.Add('暂停 / 恢复采集')
$null = $menu.Items.Add('-')
$quitItem = $menu.Items.Add('退出记忆库服务')
$notify.ContextMenuStrip = $menu
function Open-Manager {
  & (Join-Path $PSScriptRoot 'open-ui.ps1') -RuntimeDirectory $RuntimeDirectory
}
function Invoke-MemoryApi([string]$Route, [string]$Method, $Body) {
  $service = Get-Content -LiteralPath (Join-Path $RuntimeDirectory 'service.json') -Raw | ConvertFrom-Json
  $token = (Get-Content -LiteralPath (Join-Path $RuntimeDirectory 'token') -Raw).Trim()
  $headers = @{ Authorization = 'Bearer ' + $token }
  if ($Method -eq 'GET') { return Invoke-RestMethod -Uri ($service.url + '/api/' + $Route) -Headers $headers -TimeoutSec 5 }
  return Invoke-RestMethod -Uri ($service.url + '/api/' + $Route) -Method $Method -Headers $headers -ContentType 'application/json' -Body ($Body | ConvertTo-Json -Compress) -TimeoutSec 5
}
$openItem.Add_Click({ try { Open-Manager } catch { $notify.ShowBalloonTip(3000, '记忆库', '管理界面未能打开，请检查服务状态。', [System.Windows.Forms.ToolTipIcon]::Warning) } })
$notify.Add_DoubleClick({ try { Open-Manager } catch {} })
$pauseItem.Add_Click({ try { $s = Invoke-MemoryApi 'settings' 'GET' $null; $null = Invoke-MemoryApi 'settings' 'PUT' @{ paused = -not $s.paused }; $notify.Text = if ($s.paused) { '记忆库 · 后台运行' } else { '记忆库 · 采集已暂停' } } catch { $notify.ShowBalloonTip(3000, '记忆库', '无法调整采集状态。', [System.Windows.Forms.ToolTipIcon]::Warning) } })
$quitItem.Add_Click({ try { $null = Invoke-MemoryApi 'quit' 'POST' @{} } catch {} finally { [System.Windows.Forms.Application]::Exit() } })
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.Add_Tick({ try { $s = Invoke-MemoryApi 'settings' 'GET' $null; $notify.Text = if ($s.paused) { '记忆库 · 采集已暂停' } else { '记忆库 · 后台运行' } } catch { [System.Windows.Forms.Application]::Exit() } })
$timer.Start()
try { [System.Windows.Forms.Application]::Run() } finally { $timer.Stop(); $timer.Dispose(); $notify.Visible = $false; $notify.Dispose(); Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue; $trayMutex.ReleaseMutex(); $trayMutex.Dispose() }
