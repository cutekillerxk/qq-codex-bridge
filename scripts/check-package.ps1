# Validate the portable package against the build directory, then start its backend
# with a new local data directory and no credentials or network connection.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression.FileSystem
. (Join-Path $PSScriptRoot 'release-hash.ps1')
$root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
& node.exe (Join-Path $PSScriptRoot 'check-license.ts')
if ($LASTEXITCODE -ne 0) { throw 'Project license check failed' }
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Unexpected version' }
$file = Join-Path $root "dist\QQ-Codex-Bridge-$version.zip"
$expected = (Get-Content -LiteralPath ($file + '.sha256') -Raw -Encoding UTF8).TrimEnd()
$actual = (Get-ReleaseFileHash $file).ToLowerInvariant() + '  ' + [IO.Path]::GetFileName($file)
if ($actual -cne $expected) { throw 'Release checksum or archive name mismatch' }
$zip = [IO.Compression.ZipFile]::OpenRead($file)
$names = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
try {
    foreach ($entry in $zip.Entries) {
        if ($entry.FullName -cnotmatch '^QQ-Codex-Bridge/(.+)$') { throw 'Archive entry before root' }
        $name = $Matches[1]
        if ($name -match '(^/|\\|:|//|(^|/)\.{1,2}(/|$)|(^|/)\.|[. ](/|$)|^src/(games/|host\.ts$)|\.(secret|key|pem|p12|pfx|har|dmp|db)$|\.sqlite|\.env|\.log$|\.cmd$|settings\.json|/auth\.|^local/|^dist/|^test/|^scripts/|\.bak-|\.dpapi)' -or
            -not $names.Add($name)) { throw "Unexpected archive file: $name" }
        $source = [IO.Path]::GetFullPath((Join-Path $root $name))
        if (-not $source.StartsWith($root + '\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid output path' }
        $inputStream = $entry.Open()
        try { $hash = Get-ReleaseStreamHash $inputStream } finally { $inputStream.Dispose() }
        if ($hash -ne (Get-ReleaseFileHash $source)) { throw "Rebuild the archive for $name" }
    }
    foreach ($name in @('QQ Codex.exe','WebView2Loader.dll','Microsoft.Web.WebView2.WinForms.dll',
                         'Microsoft.Web.WebView2.Core.dll','src/desktop.ts','src/desktop-config.ts',
                         'src/sessions.ts','src/history.ts','src/private-language.ts','src/desktop-link.ts','web/index.html','web/app.js','web/app.css',
                         'web/settings.js','web/sessions.js','web/icons.js','web/qq-guide.js','runtime/node.exe','runtime/LICENSE.txt',
                         'node_modules/@tencent-connect/qqbot-nodejs/dist/index.js','node_modules/ws/index.js',
                         'node_modules/@tencent-connect/qqbot-nodejs/LICENSE','node_modules/ws/LICENSE',
                         'desktop/WebView2-LICENSE.txt','desktop/WebView2-NOTICE.txt','THIRD_PARTY_NOTICES.md',
                         'LICENSE','package.json','package-lock.json','README.md','CHANGELOG.md','SECURITY.md','CONTRIBUTING.md','docs/images/chats.png',
                         'docs/qq-bot-setup.md','docs/images/first-guide.png','docs/images/first-credentials.png','docs/images/qq-settings.svg','docs/images/first-connect.png', 'docs/images/first-pair.png', 'docs/images/first-practice.png','docs/images/first-projects.png','docs/images/first-desktop.png',
                         'docs/images/first-push.png','docs/images/qq-codex.svg','docs/images/qq-history.png','docs/images/qq-resume.png',
                         'docs/images/onboarding.png','src/bridge.ts','src/qq.ts','src/work.ts','src/store.ts','src/rpc.ts',
                         'src/project-target.ts','src/task-scheduler.ts','src/reply-push.ts')) {
        if (-not $names.Contains($name)) { throw "Missing portable component: $name" }
    }
    if (-not $zip.GetEntry('QQ-Codex-Bridge/LICENSE')) { throw 'Project license missing from release root' }
} finally { $zip.Dispose() }
Write-Output ("Verified archive entries and checksum: " + $names.Count)

# Extract outside the repository. Otherwise a missing dependency can be
# silently resolved from the developer's node_modules directory.
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$run = [IO.Path]::GetFullPath((Join-Path $tempRoot ('qq-codex-check-' + [guid]::NewGuid().ToString('N'))))
if ((Split-Path -Parent $run) -ne $tempRoot -or (Test-Path -LiteralPath $run)) { throw 'Unsafe probe directory' }
[void][IO.Directory]::CreateDirectory($run)
$portable = Join-Path $run 'QQ-Codex-Bridge'
$probe = Join-Path $run 'profile'
try {
    # Extract only entries that were validated. Re-check each byte of the
    # extracted payload before starting any part of it.
    $zip = [IO.Compression.ZipFile]::OpenRead($file)
    try {
        foreach ($name in $names) {
            $entry = $zip.GetEntry('QQ-Codex-Bridge/' + $name)
            $dest = [IO.Path]::GetFullPath((Join-Path $portable $name))
            if (-not $entry -or -not $dest.StartsWith($portable + '\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid extract path' }
            [void][IO.Directory]::CreateDirectory((Split-Path -Parent $dest))
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $false)
            if ((Get-ReleaseFileHash $dest) -ne (Get-ReleaseFileHash (Join-Path $root $name))) { throw 'Extracted bytes differ' }
        }
    } finally { $zip.Dispose() }
    # Exercise the actual compiled destination selector without opening a browser.
    # Load from bytes so the temporary executable can be removed after the probe.
    $assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Join-Path $portable 'QQ Codex.exe')))
    $selector = $assembly.GetType('BridgeWindow',$true).GetMethod('GuideDestination', [Reflection.BindingFlags]'Static,NonPublic')
    if (-not $selector) { throw 'Missing guide destination allowlist' }
    $targets = @{
        platform = 'https://q.qq.com/#/apps'
        bots = 'https://q.qq.com/#/app/bot'
        guide = 'https://github.com/cutekillerxk/qq-codex-bridge/blob/main/docs/qq-bot-setup.md'
    }
    $params = [Collections.Generic.Dictionary[string,object]]::new()
    foreach ($key in $targets.Keys) {
        $params['target'] = $key
        if ($selector.Invoke($null,(,$params)) -cne $targets[$key]) { throw "Wrong browser destination for $key" }
    }
    foreach ($bad in @('','platform ','PLATFORM','https://q.qq.com/#/apps','https://example.org/','file:///example','constructor',77,$null)) {
        $params['target'] = $bad
        if ($null -ne $selector.Invoke($null,(,$params))) { throw 'Unexpected guide link accepted' }
    }
    $params['target'] = 'platform'
    $params['url'] = 'https://example.org/'
    if ($null -ne $selector.Invoke($null,(,$params))) { throw 'Unexpected extra parameter accepted' }
    Write-Output 'Compiled guide links OK: 3 fixed HTTPS destinations'
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = Join-Path $portable 'runtime\node.exe'
    $psi.WorkingDirectory = $portable
    $psi.Arguments = 'src/desktop.ts'
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
    foreach ($key in @($psi.EnvironmentVariables.Keys)) {
        if ($key -match '^(NODE_OPTIONS|NODE_PATH|QQBOT_.*|QQ_CODEX_.*|CODEX_.*|OPENAI_.*)$') { $psi.EnvironmentVariables.Remove($key) }
    }
    $psi.EnvironmentVariables['QQ_CODEX_HOME'] = $probe
    $psi.EnvironmentVariables['PATH'] = (Join-Path $env:SystemRoot 'System32')
    $proc = [Diagnostics.Process]::Start($psi)
    try {
        $stdout = $proc.StandardOutput.ReadToEndAsync()
        $stderr = $proc.StandardError.ReadToEndAsync()
        $proc.StandardInput.WriteLine('{"id":1,"method":"info"}')
        $proc.StandardInput.WriteLine('{"id":2,"method":"shutdown"}')
        $proc.StandardInput.Close()
        if (-not $proc.WaitForExit(12000)) { $proc.Kill(); throw 'Offline backend did not exit' }
        $result = $stdout.Result.Split([char]10) | Where-Object { $_ -match '"id":1,' } | Select-Object -First 1 | ConvertFrom-Json
        if ($proc.ExitCode -ne 0 -or -not $result.ok -or $result.result.state.connected -or
            $result.result.draft.hasSecret -or $result.result.state.bound -or $result.result.state.invalid -or
            $result.result.state.version -ne $version -or $result.result.node -ne 'v24.16.0' -or
            $result.result.draft.localHistory -or $result.result.draft.autoDesktop -or
            $result.result.draft.sandbox -ne 'read-only' -or $result.result.draft.appId -or
            $result.result.configDir -ne $probe -or $result.result.sampleDir -ne (Join-Path $portable 'sample-project')) { throw 'Offline runtime validation failed' }
        Write-Output ("Offline desktop service OK: " + $result.result.node)
    } finally {
        $proc.Dispose()
    }
} finally {
    # Delete only files created under this run's unique temporary directory.
    $owned = (Split-Path -Parent $run) -eq $tempRoot -and (Split-Path -Leaf $run) -match '^qq-codex-check-[a-f0-9]{32}$'
    if ($owned -and (Test-Path -LiteralPath $run -PathType Container) -and
        -not ((Get-Item -LiteralPath $run -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        $dirs = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
        [void]$dirs.Add($run)
        $ownedFiles = @($names | ForEach-Object { Join-Path $portable $_ })
        foreach ($name in @('state.sqlite','instance.sqlite','state.sqlite-journal','instance.sqlite-journal')) {
            $ownedFiles += (Join-Path $probe ('unconfigured-live\' + $name))
        }
        foreach ($path in $ownedFiles) {
            $full = [IO.Path]::GetFullPath($path)
            if (-not $full.StartsWith($run + '\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Probe path escaped' }
            $parent = Split-Path -Parent $full
            while ($parent -ne $run) {
                if ((Test-Path -LiteralPath $parent) -and ((Get-Item -LiteralPath $parent -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected probe link' }
                if (-not $dirs.Add($parent)) { break }
                $parent = Split-Path -Parent $parent
            }
            if ([IO.File]::Exists($full)) { [IO.File]::Delete($full) }
        }
        foreach ($dir in ($dirs | Sort-Object -Property Length -Descending)) {
            if ([IO.Directory]::Exists($dir) -and -not (Get-ChildItem -LiteralPath $dir -Force)) { [IO.Directory]::Delete($dir,$false) }
        }
    }
}
