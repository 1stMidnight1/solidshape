# Installs or updates SolidShape on Windows and starts it in the background. In PowerShell:
#   irm https://raw.githubusercontent.com/1stMidnight1/solidshape/master/install.ps1 | iex
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $dir = if ($env:SOLIDSHAPE_HOME) { $env:SOLIDSHAPE_HOME } else { Join-Path $HOME 'solidshape' }
  $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
  $temp = Join-Path ([IO.Path]::GetTempPath()) "solidshape-$PID"
  New-Item -ItemType Directory -Force $temp | Out-Null
  function Assert-Done([string]$what) { if ($LASTEXITCODE) { throw "$what failed." } }
  try {
    # Node.js: the one that is installed, or a copy just for SolidShape.
    $own = Join-Path $dir 'bin\node\node.exe'
    $node = if (Test-Path $own) { $own } else { (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source }
    if (-not $node -or [int]((& $node -p 'process.versions.node') -split '\.')[0] -lt 22) {
      Write-Host 'Downloading Node.js...'
      $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
      $from = 'https://nodejs.org/dist/latest-v24.x'
      $sums = (Invoke-WebRequest -UseBasicParsing "$from/SHASUMS256.txt").Content
      if ($sums -is [byte[]]) { $sums = [Text.Encoding]::UTF8.GetString($sums) }
      if ($sums -notmatch "([0-9a-f]{64})\s+(node-v[\d.]+-win-$arch)\.zip") { throw 'Node.js could not be found.' }
      $sum, $name = $Matches[1], $Matches[2]
      Invoke-WebRequest -UseBasicParsing "$from/$name.zip" -OutFile "$temp\node.zip"
      if ((Get-FileHash "$temp\node.zip" -Algorithm SHA256).Hash -ne $sum) { throw 'The download is damaged. Run the installer again.' }
      & $tar -xf "$temp\node.zip" -C $temp; Assert-Done 'Unpacking Node.js'
      New-Item -ItemType Directory -Force (Join-Path $dir 'bin') | Out-Null
      if (Test-Path (Join-Path $dir 'bin\node')) { Remove-Item -Recurse -Force (Join-Path $dir 'bin\node') }
      Move-Item "$temp\$name" (Join-Path $dir 'bin\node')
      $node = $own
    }
    if (Test-Path (Join-Path $dir '.git')) {
      git -C $dir pull --ff-only; Assert-Done 'Updating'
      & $node (Join-Path $dir 'setup.mjs') --start; Assert-Done 'Setup'
    } else {
      Write-Host 'Downloading SolidShape...'
      Invoke-WebRequest -UseBasicParsing 'https://github.com/1stMidnight1/solidshape/archive/refs/heads/master.zip' -OutFile "$temp\solidshape.zip"
      & $tar -xf "$temp\solidshape.zip" -C $temp; Assert-Done 'Unpacking SolidShape'
      & $node "$temp\solidshape-master\setup.mjs" --into $dir --start; Assert-Done 'Setup'
    }
  } finally { Remove-Item -Recurse -Force $temp -ErrorAction SilentlyContinue }
}
