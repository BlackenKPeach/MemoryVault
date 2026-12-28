$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
function Get-ArchiveHash([string]$file) {
  $algorithm = [Security.Cryptography.SHA256]::Create()
  $stream = [IO.File]::OpenRead($file)
  try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
  finally { $stream.Dispose(); $algorithm.Dispose() }
}
Push-Location -LiteralPath $projectDirectory
try {
  Import-Module Microsoft.PowerShell.Utility -ErrorAction Stop
  Import-Module Microsoft.PowerShell.Archive -ErrorAction Stop
  if (-not [Environment]::Is64BitOperatingSystem) { throw '打包需要 Windows x64。' }
  $nodeExecutable = $null
  $command = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($command) {
    $versionText = & $command.Source --version
    $npmCandidate = Join-Path (Split-Path -Parent $command.Source) 'node_modules\npm\bin\npm-cli.js'
    if ($LASTEXITCODE -eq 0 -and [version]($versionText.TrimStart('v')) -ge [version]'22.12.0' -and (Test-Path -LiteralPath $npmCandidate)) { $nodeExecutable = $command.Source }
  }
  if (-not $nodeExecutable) {
    # A pinned, verified Node distribution supplies both Node and npm on a fresh machine.
    $toolsDirectory = Join-Path $projectDirectory 'build\tools'
    $nodeDirectory = Join-Path $toolsDirectory 'node-v24.20.0-win-x64'
    $nodeExecutable = Join-Path $nodeDirectory 'node.exe'
    if (-not (Test-Path -LiteralPath $nodeExecutable)) {
      New-Item -ItemType Directory -Path $toolsDirectory -Force | Out-Null
      $archive = Join-Path $toolsDirectory 'node-v24.20.0-win-x64.zip'
      $expectedHash = '6cac9ffbca8f6a47091e4b5c772e0606049c3871cb67d900c0cedde630e545ba'
      Write-Host '准备独立打包环境（首次运行需要联网）...'
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      if (-not (Test-Path -LiteralPath $archive) -or (Get-ArchiveHash $archive) -ne $expectedHash) {
        Invoke-WebRequest -UseBasicParsing -Uri 'https://cdn.npmmirror.com/binaries/node/v24.20.0/node-v24.20.0-win-x64.zip' -OutFile $archive -TimeoutSec 180
      }
      if ((Get-ArchiveHash $archive) -ne $expectedHash) { throw 'Node 下载校验失败，已停止打包。' }
      Microsoft.PowerShell.Archive\Expand-Archive -LiteralPath $archive -DestinationPath $toolsDirectory -Force
    }
  }
  $env:PATH = (Split-Path -Parent $nodeExecutable) + ';' + $env:PATH
  $builderFile = Join-Path $projectDirectory 'node_modules\electron-builder\cli.js'
  $electronPackage = Join-Path $projectDirectory 'node_modules\electron\package.json'
  if (-not (Test-Path -LiteralPath $builderFile) -or -not (Test-Path -LiteralPath $electronPackage) -or -not (Test-Path -LiteralPath 'node_modules\yaml\package.json') -or -not (Test-Path -LiteralPath 'node_modules\fflate\package.json')) {
    $npm = Join-Path (Split-Path -Parent $nodeExecutable) 'node_modules\npm\bin\npm-cli.js'
    if (-not (Test-Path -LiteralPath $npm)) { throw '当前 Node 环境缺少 npm，请安装完整 Node.js 后重试。' }
    Write-Host '按锁文件安装打包依赖...'
    & $nodeExecutable $npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --cache=build/npm-cache
    if ($LASTEXITCODE -ne 0) { throw '打包依赖安装失败，请检查网络后重试。' }
  }
  & $nodeExecutable scripts/prepare-desktop.mjs
  if ($LASTEXITCODE -ne 0) { throw '桌面运行环境准备失败。' }
  & $nodeExecutable scripts/build-windows.mjs
  if ($LASTEXITCODE -ne 0) { throw '打包失败，请查看上方错误；没有操作现有记忆库。' }
  Write-Host ''
  Write-Host '打包成功！安装包及无数据检查报告位于本项目 dist 目录。' -ForegroundColor Green
  exit 0
} catch {
  Write-Host $_.ScriptStackTrace
  Write-Host $_.InvocationInfo.PositionMessage
  Write-Host ('打包失败：' + $_.Exception.Message) -ForegroundColor Red
  exit 1
} finally {
  Pop-Location
}
