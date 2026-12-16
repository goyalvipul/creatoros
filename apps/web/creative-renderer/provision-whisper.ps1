# Run once on the Windows processing machine as the existing agent account.
# Dedicated venv/model; no changes to VoiceStudio or other Python environments.
param(
  [string]$RuntimeDir = "$env:LOCALAPPDATA\KemokemVideoRuntime",
  [ValidateSet("small","medium","large-v3")] [string]$Model = "small",
  [ValidateSet("cpu","cuda")] [string]$Device = "cpu"
)
$ErrorActionPreference = "Stop"
$RuntimeDir = [System.IO.Path]::GetFullPath($RuntimeDir)
New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null
$Venv = Join-Path $RuntimeDir "whisper-venv"
if (!(Test-Path (Join-Path $Venv "Scripts\python.exe"))) {
  & py -3.12 -m venv $Venv
  if ($LASTEXITCODE -ne 0) { throw "Python 3.12 is required" }
}
$Python = Join-Path $Venv "Scripts\python.exe"
& $Python -m pip install "faster-whisper==1.2.1"
if ($LASTEXITCODE -ne 0) { throw "Whisper installation failed" }
$ModelDir = Join-Path $RuntimeDir ("faster-whisper-" + $Model)
& $Python -c "import sys; from huggingface_hub import snapshot_download; snapshot_download(repo_id='Systran/faster-whisper-'+sys.argv[1],local_dir=sys.argv[2],allow_patterns=['config.json','model.bin','tokenizer.json','vocabulary.*','preprocessor_config.json'])" $Model $ModelDir
if ($LASTEXITCODE -ne 0) { throw "Model download failed" }
& $Python -c "import sys; from faster_whisper import WhisperModel; WhisperModel(sys.argv[1],device=sys.argv[2],compute_type='float16' if sys.argv[2]=='cuda' else 'int8',local_files_only=True); print('Local Whisper model load passed')" $ModelDir $Device
if ($LASTEXITCODE -ne 0) { throw "Model load failed; check CUDA/cuDNN or choose CPU." }
Write-Host "Set these values in the existing agent process environment (no service modified):"
Write-Host "UGC_WHISPER_PYTHON=$Python"
Write-Host "UGC_WHISPER_MODEL=$ModelDir"
Write-Host "UGC_WHISPER_DEVICE=$Device"
