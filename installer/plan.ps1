# The practice run for a PC without Node: looks at the PC and shows the same plan as setup.mjs. It downloads and changes nothing.
# The tests compare the two, so change both together. Card, Ram and Disk are only for those tests.
param([string]$To, [string[]]$Card, [double]$Ram = 0, [double]$Disk = 0, [switch]$AsObject)
$ErrorActionPreference = 'Stop'
$inv = [Globalization.CultureInfo]::InvariantCulture
function Format-Size($n) { if ($n -ge 1e9) { ($n / 1e9).ToString('0.0', $inv) + ' GB' } else { "$([math]::Max(1, [math]::Round($n / 1e6))) MB" } }
function Get-Sum($l) { ($l | Measure-Object -Property size -Sum).Sum }
$p = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'parts.json') | ConvertFrom-Json
if (-not $PSBoundParameters.ContainsKey('Card')) {
  $Card = @(); if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) { $Card = @(nvidia-smi '--query-gpu=name,memory.total,memory.free,driver_version,compute_cap' '--format=csv,noheader,nounits'); if ($LASTEXITCODE -ne 0) { $Card = @() } }
  $Ram = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1MB)
  $d = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$([IO.Path]::GetPathRoot($To).TrimEnd('\') -replace "'", '')'"; if ($d) { $Disk = $d.FreeSpace }
}
$s = $p.strata; $no = " Vanta needs Strata, so the installer stops here."
$all = @($Card | Where-Object { $_ } | ForEach-Object { $x = $_.Split(',').Trim(); [pscustomobject]@{ name = $x[0]; total = [double]$x[1]; driver = [double]$x[3]; cap = [double]$x[4] } })
if (-not $all) { throw "No NVIDIA graphics card was found. Strata needs an RTX card, 20 series or newer, with its driver from nvidia.com/drivers.$no" }
$c = $all | Where-Object { $_.cap -ge $s.cap } | Sort-Object total -Descending | Select-Object -First 1
if (-not $c) { throw "Your $($all[0].name) is too old. Strata needs an RTX card, 20 series or newer.$no" }
if ($c.total -lt $s.card) { throw "Your $($c.name) has $([math]::Round($c.total / 1024)) GB. Strata needs a graphics card with at least 6 GB.$no" }
if ($Ram -lt $s.ram) { throw "This PC has $([math]::Round($Ram / 1024)) GB of memory. It needs at least 16 GB.$no" }
if ($c.driver -lt $s.driver) { throw "The driver of your $($c.name) is too old for Strata ($($c.driver.ToString($inv)), it needs $($s.driver.ToString($inv))). Get the newest one from nvidia.com/drivers and start this again." }
$m = $p.models | Where-Object { $c.total -ge $_.card -and $Ram -ge $_.ram -and $c.total -ge $_.best } | Select-Object -First 1
function Get-Plan($m) {
$zips = (Get-Sum $p.swap.files) + (Get-Sum $s.files); $get = $zips + $s.engine + $m.size; $need = $get + $zips * 3 + $s.engine * 2 + $m.extra
$free = if ($m.uncensored) { " This model is uncensored: it refuses much less, so judge its answers yourself." } else { '' }
$normal = if (-not ($p.models | Where-Object { $_.uncensored -and $c.total -ge $_.card -and $Ram -ge $_.ram })) { "`nThe uncensored chat model needs a 12 GB graphics card and 32 GB of memory, so this PC gets the normal one." } else { '' }
$slow = if ($c.total -lt 11500 -or $Ram -lt 30000) { "`nIt will run, but slowly: Strata suggests a graphics card with 12 GB, and 32 GB of memory helps." } else { '' }
$about = "$($c.name) with $([math]::Round($c.total / 1024)) GB, $([math]::Round($Ram / 1024)) GB of memory"
if ($AsObject) {
  $text = "Downloads: $(Format-Size $get)`n`n  •  Strata, which runs the chat model: $(Format-Size ((Get-Sum $s.files) + $s.engine)) from github.com ($($s.license))`n  •  llama-swap, which starts and stops Strata: $(Format-Size (Get-Sum $p.swap.files)) from github.com ($($p.swap.license))`n  •  $($m.name): $(Format-Size $m.size) from huggingface.co ($($m.license)).$free`n  •  Node.js, if this PC doesn't have it: $(Format-Size $p.node.size) from nodejs.org ($($p.node.license))`n`nEach file is checked before it's used. While installing it needs about $(Format-Size $need) free.`n`nThen it puts a Vanta shortcut on your desktop and offers a speed test."
  return [pscustomobject]@{ id = $m.id; name = $m.name; build = $m.build; about = $m.about.Substring(0, 1).ToUpper() + $m.about.Substring(1); sizeText = Format-Size $m.size; get = $get; need = $need; plan = $text; about2 = "$about$slow$normal" }
}
@"

This PC: $($c.name) with $([math]::Round($c.total / 1024)) GB, $([math]::Round($Ram / 1024)) GB of memory, $(Format-Size $Disk) free where Vanta goes.$slow$normal

The plan, in ${To}:
  1. Copy Vanta there.
  2. Get $($s.what): $(Format-Size ((Get-Sum $s.files) + $s.engine)) from github.com ($($s.license)).
  3. Get $($p.swap.what): $(Format-Size (Get-Sum $p.swap.files)) from github.com ($($p.swap.license)).
  4. Get the chat model $($m.name): $(Format-Size $m.size) from huggingface.co ($($m.license)).$free
  5. Put a Vanta shortcut on your desktop.
  6. Speed test: find the fastest settings for this PC. It asks you first.

Downloads: $(Format-Size $get). Each file is checked before it's used.
Nothing is opened to the internet, and it needs no administrator rights.
"@
"Before all that, it gets Node.js, which runs Vanta: $(Format-Size $p.node.size) from nodejs.org ($($p.node.license))."
if ($Disk -lt $need) { "`nThere isn't enough room for this. It needs about $(Format-Size $need) free." }
"`nPractice run: nothing was downloaded or changed."
}
if (-not $AsObject) { Get-Plan $m; return }
$others = $p.models | Where-Object { $c.total -ge $_.card -and $Ram -ge $_.ram -and $_.id -ne $m.id }
$fits = @(@($m) + @($others) | Where-Object { $_ } | ForEach-Object { Get-Plan $_ })
for ($i = 0; $i -lt $fits.Count; $i++) { $fits[$i] | Add-Member bestShown $(if ($i) { 'Collapsed' } else { 'Visible' }) }
$note = if (($m.uncensored)) { 'The uncensored one refuses much less than the normal one, so judge its answers yourself.' } else { 'The uncensored chat model needs a 12 GB graphics card and 32 GB of memory, so this PC gets the normal one.' }
[pscustomobject]@{ pc = $fits[0].about2; disk = $Disk; note = $note; fits = $fits }
