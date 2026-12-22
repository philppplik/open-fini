# Installs the NSIS and the MSI package, uses the commands the way a new terminal finds them, and removes them again.
# For a throwaway CI runner only: it changes PATH and installs software. Used by .github/workflows/installed-cli.yml.
param([Parameter(Mandatory)][string]$Bundle)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'This script is for CI runners.' }

$envKey = 'HKCU:\Environment'
function Get-RawPath { (Get-Item $envKey).GetValue('Path', '', 'DoNotExpandEnvironmentNames') }
function Assert($ok, $what) { if (-not $ok) { throw "FAILED: $what" } else { Write-Host "ok  $what" } }
# what cmd.exe finds with the PATH a new terminal gets, without the made-up entries: cmd.exe finds nothing in a PATH of
# more than 8191 characters, and they only have to survive
function Invoke-NewTerminal($line) {
  $old = $env:Path
  $all = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = ($all -split ';' | Where-Object { $_ -notmatch '\\Some Tool \d+\\bin$' }) -join ';'
  try { cmd /d /c $line } finally { $env:Path = $old }
}
function Start-Setup($file, $arguments) {
  $p = Start-Process $file -ArgumentList $arguments -PassThru -Wait
  Assert ($p.ExitCode -eq 0) "$(Split-Path $file -Leaf) $arguments"
}

# a long PATH with an unexpanded entry must survive untouched
$long = '%USERPROFILE%\my tools;' + ((1..220 | ForEach-Object { "C:\Program Files\Some Tool $_\bin" }) -join ';')
Set-ItemProperty $envKey -Name Path -Value $long -Type ExpandString
Assert ($long.Length -gt 7000) "PATH of $($long.Length) characters"
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version

$nsis = (Get-ChildItem "$Bundle/nsis/*-setup.exe")[0].FullName
$root = "$env:LOCALAPPDATA\OpenFini"
Start-Setup $nsis '/S'
Assert ((Get-RawPath) -eq "$long;$root\bin") 'PATH has the folder at the end, everything else unchanged'
foreach ($name in 'ofini', 'openfini') {
  $v = Invoke-NewTerminal "$name version --json" | ConvertFrom-Json
  Assert ($v.ofini -eq $version) "$name runs version $version"
}
Invoke-NewTerminal 'openfini info missing.ofini'
Assert ($LASTEXITCODE -eq 3) 'exit code of openfini'
$s = Invoke-NewTerminal 'ofini setup --json' | ConvertFrom-Json
Assert ($s.state -eq 'installed' -and $s.onPath) 'setup status'

# installing again while an agent uses it: replaced, no second entry
$psi = [Diagnostics.ProcessStartInfo]::new("$root\bin\ofini.exe", '')
$psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.UseShellExecute = $false
Invoke-NewTerminal "ofini new proto $env:RUNNER_TEMP\a.ofini"
$psi.Arguments = "mcp --file $env:RUNNER_TEMP\a.ofini"
$agent = [Diagnostics.Process]::Start($psi)
Start-Sleep 2
Assert (-not $agent.HasExited) 'ofini mcp is running'
Start-Setup $nsis '/S /UPDATE'
Assert ((Get-RawPath) -eq "$long;$root\bin") 'no duplicate after an update'
Assert ((Invoke-NewTerminal 'ofini version') -match [regex]::Escape($version)) 'still works after an update'
$agent.StandardInput.Close(); $agent.WaitForExit(10000) | Out-Null

Start-Setup "$root\uninstall.exe" "/S _?=$root"
Assert ((Get-RawPath) -eq $long) 'uninstall restores the PATH'
Assert (-not (Test-Path "$root\bin")) 'uninstall removes the commands'

$msi = (Get-ChildItem "$Bundle/msi/*.msi")[0].FullName
Start-Setup 'msiexec.exe' "/i `"$msi`" /qn /norestart"
$machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
Assert (($machine -split ';' | Where-Object { $_ -match '\\OpenFini\\bin\\?$' }).Count -eq 1) 'MSI adds one entry to the PATH'
foreach ($name in 'ofini', 'openfini') {
  Assert ((Invoke-NewTerminal "$name version") -match [regex]::Escape($version)) "$name from the MSI"
}
$s = Invoke-NewTerminal 'ofini setup --json' | ConvertFrom-Json
Assert ($s.state -eq 'installed' -and $s.method -eq 'msi') "MSI status ($($s.state), $($s.method))"
Start-Setup 'msiexec.exe' "/x `"$msi`" /qn /norestart"
Assert ([Environment]::GetEnvironmentVariable('Path', 'Machine') -notmatch 'OpenFini') 'MSI uninstall restores the PATH'
