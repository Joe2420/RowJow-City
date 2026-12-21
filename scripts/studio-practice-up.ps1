# Starts the local model servers the studio needs if they are not answering, and waits until they do.
# Used by scripts\studio-practice.cmd (the nightly practice). Exit 1 if one does not come up in time.
param([string]$Ai = "C:\Users\joep0\AI")
$ErrorActionPreference = "Continue"

function Test-Up([string]$url) {
  try { $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 4; return $r.StatusCode -lt 500 } catch { return $false }
}
function Wait-Up([string]$name, [string]$url, [int]$seconds) {
  $until = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $until) { if (Test-Up $url) { Write-Output "$(Get-Date -Format s) $name up"; return $true }; Start-Sleep 5 }
  Write-Output "$(Get-Date -Format s) $name did NOT come up at $url"; return $false
}
function Start-Hidden([string]$cmd, [string]$dir) {
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "`"$cmd`"" -WorkingDirectory $dir -WindowStyle Hidden
}

$ok = $true
Write-Output "$(Get-Date -Format s) checking the model servers"

# Docker Desktop (speech-to-text container; the editor renders in Docker too).
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Output "$(Get-Date -Format s) starting Docker Desktop"
  Start-Process "C:\Program Files\Docker\Docker\Docker Desktop.exe"
  $until = (Get-Date).AddMinutes(4)
  do { Start-Sleep 10; docker info *> $null } while ($LASTEXITCODE -ne 0 -and (Get-Date) -lt $until)
  if ($LASTEXITCODE -ne 0) { Write-Output "Docker did NOT start"; $ok = $false }
}
if (-not (Test-Up "http://127.0.0.1:8001/health")) {
  Push-Location (Join-Path $PSScriptRoot "..")
  docker compose --profile whisper up -d whisper | Out-Null
  Pop-Location
}
$ok = (Wait-Up "speech-to-text" "http://127.0.0.1:8001/health" 180) -and $ok

if (-not (Test-Up "http://127.0.0.1:11434/api/version")) {
  $exe = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama.exe"
  Start-Process -FilePath $exe -ArgumentList "serve" -WindowStyle Hidden
}
$ok = (Wait-Up "Ollama" "http://127.0.0.1:11434/api/version" 120) -and $ok

if (-not (Test-Up "http://127.0.0.1:8188/system_stats")) { Start-Hidden "$Ai\ComfyUI_windows_portable\start_rowjow.cmd" "$Ai\ComfyUI_windows_portable" }
$ok = (Wait-Up "ComfyUI" "http://127.0.0.1:8188/system_stats" 300) -and $ok

if (-not (Test-Up "http://127.0.0.1:8002/health")) { Start-Hidden "$Ai\ace-step\start_rowjow.cmd" "$Ai\ace-step" }
$ok = (Wait-Up "ACE-Step music" "http://127.0.0.1:8002/health" 300) -and $ok

if (-not (Test-Up "http://127.0.0.1:8004/health")) { Start-Hidden "$Ai\voice\start.cmd" "$Ai\voice" }
$ok = (Wait-Up "Chatterbox voice" "http://127.0.0.1:8004/health" 180) -and $ok

if (Test-Path "$Ai\qwen-tts\start.cmd") {
  if (-not (Test-Up "http://127.0.0.1:8005/health")) { Start-Hidden "$Ai\qwen-tts\start.cmd" "$Ai\qwen-tts" }
  $ok = (Wait-Up "Qwen3-TTS voice" "http://127.0.0.1:8005/health" 180) -and $ok
}

if (-not $ok) { exit 1 }
exit 0
