# Do not depend on the Windows PowerShell Utility module being on the caller's PSModulePath.
function Get-ReleaseStreamHash([IO.Stream]$Stream) {
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($algorithm.ComputeHash($Stream)).Replace('-', '') }
    finally { $algorithm.Dispose() }
}
function Get-ReleaseFileHash([string]$File) {
    $stream = [IO.File]::OpenRead($File)
    try { return Get-ReleaseStreamHash $stream }
    finally { $stream.Dispose() }
}
