param([Parameter(Mandatory=$true)][string]$RuntimeDirectory, [ValidateSet('tray','open-ui')][string]$ScriptName)
$ErrorActionPreference = 'Stop'
$scriptFile = Join-Path $PSScriptRoot ($ScriptName + '.ps1')
$arguments = @('-NoProfile', '-NonInteractive', '-STA', '-File', ('"' + $scriptFile + '"'), '-RuntimeDirectory', ('"' + $RuntimeDirectory + '"'))
$child = Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList $arguments -RedirectStandardOutput (Join-Path $RuntimeDirectory ($ScriptName + '.stdout.log')) -RedirectStandardError (Join-Path $RuntimeDirectory ($ScriptName + '.stderr.log')) -PassThru
[Console]::Out.Write($child.Id)
