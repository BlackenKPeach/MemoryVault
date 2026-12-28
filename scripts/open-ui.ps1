param([Parameter(Mandatory=$true)][string]$RuntimeDirectory)
$ErrorActionPreference = 'Stop'
$appDirectory = Split-Path -Parent $PSScriptRoot
$desktopExecutable = Join-Path $appDirectory 'node_modules\electron\dist\electron.exe'
if (Test-Path -LiteralPath $desktopExecutable) {
  $desktopEntry = Join-Path $appDirectory 'desktop\main.mjs'
  $desktopArgs = @(('"' + $desktopEntry + '"'), '--runtime', ('"' + $RuntimeDirectory + '"'))
  Start-Process -FilePath $desktopExecutable -ArgumentList $desktopArgs -WorkingDirectory $appDirectory -RedirectStandardOutput (Join-Path $RuntimeDirectory 'desktop.stdout.log') -RedirectStandardError (Join-Path $RuntimeDirectory 'desktop.stderr.log')
  exit 0
}
throw '桌面窗口组件尚未准备好，请在工程目录运行 npm install。'
