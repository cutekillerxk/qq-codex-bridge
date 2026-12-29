# Build a Windows ZIP from the source and the two locked runtime packages.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
& node.exe (Join-Path $PSScriptRoot 'check-license.ts')
if ($LASTEXITCODE -ne 0) { throw 'Project license check failed' }
& (Join-Path $PSScriptRoot 'stage-runtime.ps1')
$program = Join-Path $root 'QQ Codex.exe'
if (-not (Test-Path -LiteralPath $program) -or (Get-ChildItem (Join-Path $root 'desktop') -File |
    Where-Object { $_.Extension -in @('.cs','.manifest') -and $_.LastWriteTimeUtc -gt (Get-Item $program).LastWriteTimeUtc })) {
    & (Join-Path $PSScriptRoot 'build-desktop.ps1')
}
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Encoding UTF8 -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Unexpected version' }
if ((Get-Item $program).VersionInfo.FileVersion -ne ($version + '.0')) { throw 'Rebuild desktop for this version' }
$dist = Join-Path $root 'dist'
[void][IO.Directory]::CreateDirectory($dist)
if ((Get-Item -LiteralPath $dist -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected dist link' }
$fileName = 'QQ-Codex-Bridge-' + $version + '.zip'
$target = Join-Path $dist $fileName
$temp = Join-Path $dist (([guid]::NewGuid().ToString('N')) + '.zip')
$names = [Collections.Generic.List[string]]::new()

function Add-ReleaseFile([string]$RelativeName) {
    $resolved = [IO.Path]::GetFullPath((Join-Path $root $RelativeName))
    if (-not $resolved.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected release path' }
    $entry = Get-Item -LiteralPath $resolved -Force
    if ($entry.PSIsContainer) { throw ('Expected a file: ' + $RelativeName) }
    $current = $resolved
    while ($current -ne $root) {
        if ((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw ('Unexpected release link: ' + $RelativeName)
        }
        $current = Split-Path -Parent $current
    }
    $names.Add($RelativeName.Replace('\','/'))
}

$files = @(
    'QQ Codex.exe', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll',
    'desktop/WebView2-LICENSE.txt', 'desktop/WebView2-NOTICE.txt', 'runtime/node.exe', 'runtime/LICENSE.txt',
    'web/app.css', 'web/app.js', 'web/index.html', 'web/icons.js', 'web/qq-guide.js', 'web/settings.js', 'web/sessions.js',
    'LICENSE', 'README.md', 'CHANGELOG.md', 'SECURITY.md', 'CONTRIBUTING.md', 'THIRD_PARTY_NOTICES.md',
    'docs/qq-bot-setup.md', 'docs/images/first-guide.png', 'docs/images/first-credentials.png', 'docs/images/qq-settings.svg', 'docs/images/first-connect.png', 'docs/images/first-pair.png', 'docs/images/first-practice.png', 'docs/images/first-projects.png', 'docs/images/first-desktop.png',
    'docs/images/first-push.png', 'docs/images/qq-codex.svg', 'docs/images/qq-history.png', 'docs/images/qq-resume.png', 'docs/images/chats.png',
    'docs/images/onboarding.png', 'docs/配置与排错.md', 'docs/开发与验收.md', 'docs/架构复盘.md', 'package.json', 'package-lock.json', 'sample-project/验收.txt',
    'src/desktop.ts', 'src/desktop-config.ts', 'src/desktop-link.ts', 'src/history.ts', 'src/sessions.ts', 'src/private-language.ts',
    'src/bridge.ts', 'src/codex.ts', 'src/config.ts', 'src/core.ts', 'src/project-target.ts', 'src/task-scheduler.ts',
    'src/permissions.ts', 'src/qq.ts', 'src/reply-push.ts', 'src/rpc.ts', 'src/store.ts', 'src/work.ts'
)
foreach ($name in $files) { Add-ReleaseFile $name }
$sdk = 'node_modules/@tencent-connect/qqbot-nodejs'
$ws = 'node_modules/ws'
foreach ($name in @("$sdk/LICENSE","$sdk/package.json","$sdk/README.zh-CN.md","$ws/LICENSE","$ws/README.md",
                    "$ws/package.json","$ws/wrapper.mjs","$ws/index.js","$ws/browser.js")) {
    Add-ReleaseFile $name
}
# npm uses an empty key for the root project. Windows PowerShell 5.1 needs a name.
$lock = (Get-Content -LiteralPath (Join-Path $root 'package-lock.json') -Raw -Encoding UTF8) -replace '(?m)^(\s*)""\s*:', '$1"root":'
$packages = ($lock | ConvertFrom-Json).packages
foreach ($pkg in @($sdk, $ws)) {
    $info = Get-Content -LiteralPath (Join-Path $root "$pkg/package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($info.version -ne $packages.$pkg.version) { throw "Run npm ci first: $pkg" }
}
foreach ($folder in @("$sdk/dist","$ws/lib")) {
    foreach ($entry in Get-ChildItem -LiteralPath (Join-Path $root $folder) -Recurse -File) {
        if ($entry.Name -match '\.(js|d\.ts)$') { Add-ReleaseFile $entry.FullName.Substring($root.Length + 1) }
    }
}
if (-not $names.Contains("$sdk/dist/index.js") -or -not $names.Contains("$ws/lib/websocket.js")) { throw 'Missing runtime' }

$zip = [IO.Compression.ZipFile]::Open($temp, [IO.Compression.ZipArchiveMode]::Create, [Text.Encoding]::UTF8)
try {
    foreach ($name in ($names | Sort-Object)) {
        $entry = $zip.CreateEntry("QQ-Codex-Bridge/$name", [IO.Compression.CompressionLevel]::Optimal)
        $entry.LastWriteTime = [DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
        $sourceStream = [IO.File]::OpenRead((Join-Path $root $name))
        try {
            $outputStream = $entry.Open()
            try { $sourceStream.CopyTo($outputStream) }
            finally { $outputStream.Dispose() }
        } finally { $sourceStream.Dispose() }
    }
} finally { $zip.Dispose() }
foreach ($item in @($target, ($target + '.sha256'))) {
    if ((Test-Path -LiteralPath $item) -and ((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected output link'
    }
}
if ([IO.File]::Exists($target)) { [IO.File]::Replace($temp, $target, [System.Management.Automation.Language.NullString]::Value) }
else { [IO.File]::Move($temp, $target) }
$sha = [Security.Cryptography.SHA256]::Create()
try { $hash = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($target))).Replace('-', '').ToLowerInvariant() }
finally { $sha.Dispose() }
[IO.File]::WriteAllText(($target + '.sha256'), ($hash + '  ' + $fileName + [Environment]::NewLine), [Text.Encoding]::ASCII)
Write-Output "$($names.Count) files  $target"
Write-Output "SHA-256  $hash"
