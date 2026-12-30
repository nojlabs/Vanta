# First step of the installer: finds or gets Node, then installer\setup.mjs does the rest. Needs no administrator rights.
param([string]$To = '', [string]$Node = '', [switch]$DryRun, [switch]$Yes, [switch]$Text, [string]$Talk = '', [string]$Model = '', [string]$Desktop = '')
# Talk is the folder where the window reads what happens. With it, nothing is asked here: the window already did.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$part = (Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'parts.json') | ConvertFrom-Json).node
$tmp = $null; if ($Talk) { $Yes = $true }
function Send-Window($o) { if ($Talk) { [IO.File]::AppendAllText((Join-Path $Talk 'events.jsonl'), (ConvertTo-Json -Compress $o) + "`n") } }
try {
  if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { throw 'Vanta needs a normal 64-bit Windows PC.' }
  Write-Host "`n  Vanta installer`n"
  if (-not $To) {
    $best = Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Sort-Object FreeSpace -Descending | Select-Object -First 1
    $To = "$($best.DeviceID)\Vanta"
    if (-not $Yes) { if ($DryRun) { Write-Host "This is a practice run: nothing will be downloaded or installed. The folder is only for showing the plan."; Write-Host }; $said = Read-Host "$(if ($DryRun) { 'Which folder would you use?' } else { 'Where should Vanta go?' }) Press Enter for $To"; if ("$said".Trim()) { $To = "$said".Trim().Trim('"') } }
  }
  if (-not [IO.Path]::IsPathRooted($To)) { throw 'Type the whole folder, like D:\Vanta.' }
  $To = [IO.Path]::GetFullPath($To).TrimEnd('\')
  if ($To.Length -lt 4) { throw 'Pick a folder, not a whole drive.' }
  $own = Join-Path $To 'parts\nodejs\node.exe'
  if (-not $Node) {
    if (Test-Path $own) { $Node = $own }
    else {
      $have = Get-Command node -ErrorAction SilentlyContinue
      if ($have) { $v = & $have.Source --version; if ($v -match '^v(\d+)\.' -and [int]$Matches[1] -ge 24) { $Node = $have.Source } }
    }
  }
  if (-not $Node -and $DryRun) { & (Join-Path $PSScriptRoot 'plan.ps1') -To $To | Out-Host; exit 0 }
  if (-not $Node) {
    Write-Host "First it needs Node $($part.version) ($([math]::Round($part.size / 1e6)) MB, from nodejs.org), which runs Vanta. After that it checks your PC and shows the full plan."
    if (-not $Yes -and (Read-Host 'Get it now? Type yes') -notmatch '^\s*y(es)?\s*$') { Write-Host 'Nothing was downloaded.'; exit 0 }
    $parts = Join-Path $To 'parts'; New-Item -ItemType Directory -Force $parts | Out-Null
    $tmp = Join-Path $parts ('node-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $tmp | Out-Null
    $zip = Join-Path $tmp 'node.zip'; Send-Window @{ stage = 'Getting Node, which runs Vanta' }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -UseBasicParsing -Uri $part.url -OutFile $zip
    if ((Get-FileHash -Algorithm SHA256 $zip).Hash -ne $part.sha256) { throw "The Node download isn't the file it should be, so it wasn't used. Try again later." }
    Expand-Archive $zip (Join-Path $tmp 'out')
    Move-Item (Get-ChildItem (Join-Path $tmp 'out') -Directory | Select-Object -First 1).FullName (Join-Path $parts 'nodejs')
    $Node = $own
  }
  $more = @('--to', $To); if ($DryRun) { $more += '--dry' }; if ($Yes -and -not $Talk) { $more += '--yes' }; if ($Model) { $more += '--model', $Model }; if ($Talk) { $more += '--talk', $Talk }; if ($Desktop) { $more += '--desktop', $Desktop }
  & $Node (Join-Path $PSScriptRoot 'setup.mjs') @more
  exit $LASTEXITCODE
} catch { Send-Window @{ fault = $_.Exception.Message }; Write-Host "`nIt stopped: $($_.Exception.Message)" -ForegroundColor Yellow; exit 1 }
finally { if ($tmp -and (Test-Path $tmp)) { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue } }
