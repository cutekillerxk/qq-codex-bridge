# Ship the upstream Node Windows x64 executable and license. No npm download is
# performed when the exact local build and its cached license are available.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'release-hash.ps1')
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root 'runtime'
$kit = Join-Path $root 'local\build-kit'
[void][IO.Directory]::CreateDirectory($runtime)
[void][IO.Directory]::CreateDirectory($kit)
$nodeHash = 'B3094D0B49F9AD602262A9921551737BB97637C05DD357A06AE98188D7290AA3'
$licenseHash = '4573185D56580DA2B890BA34A85A409257640F1C5632EADE4300137266194D18'
function Test-ReleaseHash([string]$File, [string]$Hash) {
    return (Test-Path -LiteralPath $File -PathType Leaf) -and ((Get-ReleaseFileHash $File) -eq $Hash)
}
function Set-ReleaseRuntime([string]$Name, [string]$Hash, [string]$Source, [string]$Url) {
    $out = Join-Path $runtime $Name
    if (Test-ReleaseHash $out $Hash) { return }
    if (Test-Path -LiteralPath $out) { throw ('Unexpected runtime file, check it first: ' + $Name) }
    if (-not (Test-ReleaseHash $Source $Hash)) {
        $Source = Join-Path $kit ('node-v24.16.0-' + $Name)
        if (-not (Test-ReleaseHash $Source $Hash)) {
            if ($env:QQ_RELEASE_OFFLINE -eq '1') { throw ('Missing cached Node runtime file: ' + $Name) }
            Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Source
        }
    }
    if (-not (Test-ReleaseHash $Source $Hash)) { throw "Node 24.16.0 hash mismatch" }
    Copy-Item -LiteralPath $Source -Destination $out
}
Set-ReleaseRuntime 'node.exe' $nodeHash (Get-Command node.exe).Source 'https://nodejs.org/dist/v24.16.0/win-x64/node.exe'
Set-ReleaseRuntime 'LICENSE.txt' $licenseHash (Join-Path $kit 'Node-LICENSE-v24.16.0.txt') 'https://raw.githubusercontent.com/nodejs/node/v24.16.0/LICENSE'
