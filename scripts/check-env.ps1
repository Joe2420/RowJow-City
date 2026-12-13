# Rowjow City - Phase 0 environment inventory for joe's Windows PC.
# Read-only: it installs nothing and changes nothing.
# Run in PowerShell from the repo folder:
#   powershell -ExecutionPolicy Bypass -File scripts\check-env.ps1
# Then paste the output into the pull request or the project thread.

function Show($label, $value) { "{0,-22} {1}" -f $label, $value }
function Ver($cmd, [string[]]$arg = @("--version")) {
  $c = Get-Command $cmd -ErrorAction SilentlyContinue
  if (-not $c) { return "NOT INSTALLED" }
  try { return ((& $cmd @arg 2>&1) | Select-Object -First 1).ToString().Trim() } catch { return "found, version unknown" }
}

$os  = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$gpu = (Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join "; "

"Rowjow City environment check - $(Get-Date -Format s)"
Show "Windows"    "$($os.Caption) $($os.Version) (build $($os.BuildNumber))"
Show "CPU"        "$($cpu.Name.Trim()) ($($cpu.NumberOfLogicalProcessors) threads)"
Show "RAM"        ("{0:N1} GB" -f ($os.TotalVisibleMemorySize / 1MB))
Show "GPU"        $gpu
Show "Free disk C:" ("{0:N0} GB" -f ((Get-PSDrive C).Free / 1GB))
Show "Node"       (Ver node)
Show "pnpm"       (Ver pnpm)
Show "corepack"   (Ver corepack)
Show "Git"        (Ver git)
Show "Docker"     (Ver docker)
Show "Docker Compose" (Ver docker @("compose", "version"))
Show "WSL"        (Ver wsl @("--version"))
Show "psql"       (Ver psql)
$dockerUp = $false
if (Get-Command docker -ErrorAction SilentlyContinue) { docker info *> $null; $dockerUp = ($LASTEXITCODE -eq 0) }
Show "Docker engine running" $dockerUp
