# Build with the .NET Framework compiler included with Windows. No admin rights needed.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'release-hash.ps1')
$root = Split-Path -Parent $PSScriptRoot
$kit = Join-Path $root 'local\build-kit'
[void][IO.Directory]::CreateDirectory($kit)
$version = '1.0.4443.33'
$package = Join-Path $kit ('webview2-' + $version + '.nupkg')
$expected = 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'
if (-not (Test-Path -LiteralPath $package)) {
    if ($env:QQ_RELEASE_OFFLINE -eq '1') { throw 'Missing cached WebView2 SDK' }
    $uri = 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/' + $version + '/microsoft.web.webview2.' + $version + '.nupkg'
    Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $package
}
if ((Get-ReleaseFileHash $package) -ne $expected) { throw 'WebView2 SDK hash mismatch' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($package)
$files = @{
    'lib/net462/Microsoft.Web.WebView2.Core.dll'='Microsoft.Web.WebView2.Core.dll'
    'lib/net462/Microsoft.Web.WebView2.WinForms.dll'='Microsoft.Web.WebView2.WinForms.dll'
    'runtimes/win-x64/native/WebView2Loader.dll'='WebView2Loader.dll'
    'LICENSE.txt'='desktop\WebView2-LICENSE.txt'
    'NOTICE.txt'='desktop\WebView2-NOTICE.txt'
}
try {
    foreach ($name in $files.Keys) {
        $entry = $zip.GetEntry($name)
        if (-not $entry) { throw 'Incomplete WebView2 SDK' }
        $dest = Join-Path $root $files[$name]
        if (Test-Path -LiteralPath $dest) {
            $stream = $entry.Open()
            try { $hash = Get-ReleaseStreamHash $stream } finally { $stream.Dispose() }
            if ((Get-ReleaseFileHash $dest) -eq $hash) { continue }
        }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
    }
} finally { $zip.Dispose() }
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$iconTool = Join-Path $kit 'IconPainter.exe'
$icon = Join-Path $root 'desktop\app.ico'
& $compiler /nologo /target:exe /codepage:65001 /r:System.Drawing.dll "/out:$iconTool" (Join-Path $root 'desktop\Icon.cs')
if ($LASTEXITCODE) { throw 'Icon build failed' }
& $iconTool $icon
if ($LASTEXITCODE) { throw 'Icon generation failed' }
$exe = Join-Path $root 'QQ Codex.exe'
$refs = @('System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','System.Web.Extensions.dll',
    (Join-Path $root 'Microsoft.Web.WebView2.Core.dll'), (Join-Path $root 'Microsoft.Web.WebView2.WinForms.dll'))
$flags = @($refs | ForEach-Object { '/r:' + $_ })
$manifest = Join-Path $root 'desktop\app.manifest'
& $compiler /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ "/win32icon:$icon" "/win32manifest:$manifest" "/out:$exe" @flags (Join-Path $root 'desktop\Window.cs') (Join-Path $root 'desktop\DesktopHost.cs')
if ($LASTEXITCODE) { throw 'Desktop build failed. Exit the running instance before rebuilding.' }
Write-Output $exe
