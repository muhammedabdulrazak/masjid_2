# Run once on a new release workstation only. Keep the resulting directory private.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\environment.ps1"
$dir = Join-Path $env:USERPROFILE '.smartmasjid-tv'
if (Test-Path -LiteralPath $dir) { throw 'Key directory already exists. Restore or use your existing key.' }
New-Item -ItemType Directory -Path $dir | Out-Null
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
icacls.exe $dir /inheritance:r /grant:r "*$($identity):(OI)(CI)F" | Out-Null
if ($LASTEXITCODE) { throw 'Could not secure key directory' }
$bytes = New-Object byte[] 36
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$rng.Dispose()
$env:MASJID_KEY_PASSWORD = [Convert]::ToBase64String($bytes)
try {
    keytool.exe -genkeypair -keystore "$dir\release.p12" -alias smartmasjid -keyalg RSA -keysize 3072 -validity 12000 -storetype PKCS12 -storepass:env MASJID_KEY_PASSWORD -keypass:env MASJID_KEY_PASSWORD -dname 'CN=Smart Masjid TV'
    if ($LASTEXITCODE) { throw 'Key generation failed' }
    @('path=release.p12','alias=smartmasjid',"password=$env:MASJID_KEY_PASSWORD") | Set-Content -Encoding ASCII -LiteralPath "$dir\release.properties"
} finally {
    Remove-Item -LiteralPath Env:MASJID_KEY_PASSWORD
}
Write-Output "Back up the entire private key directory offline: $dir"
