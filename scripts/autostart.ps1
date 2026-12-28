param([ValidateSet('on','off')][string]$Mode)
$ErrorActionPreference = 'Stop'
$appDirectory = Split-Path -Parent $PSScriptRoot
$shortcutPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'MemoryVault.lnk'
if ($Mode -eq 'on') {
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut($shortcutPath)
  $link.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
  $link.Arguments = '"' + (Join-Path $appDirectory '后台启动.vbs') + '"'
  $link.WorkingDirectory = $appDirectory
  $link.WindowStyle = 1
  $link.Description = '本地记忆库后台与系统托盘'
  $link.Save()
} elseif (Test-Path -LiteralPath $shortcutPath) {
  Remove-Item -LiteralPath $shortcutPath -Force
}
