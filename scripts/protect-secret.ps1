$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
if ($env:MV_SECRET_OP) {
  $operation = $env:MV_SECRET_OP
  $value = [string]$env:MV_SECRET_VAL
} else {
  $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $operation = $request.operation
  $value = [string]$request.value
}
if ($operation -eq 'protect') {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($value)
  $protected = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
  [Console]::Out.Write([Convert]::ToBase64String($protected))
} elseif ($operation -eq 'unprotect') {
  $bytes = [System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($value), $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
  [Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($bytes))
} else { throw 'Unsupported secret operation' }
