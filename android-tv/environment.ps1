$base = Join-Path $env:LOCALAPPDATA 'SmartMasjidBuild'
if (Test-Path -LiteralPath "$base\jdk\bin\java.exe") { $env:JAVA_HOME = Join-Path $base 'jdk' }
if (Test-Path -LiteralPath "$base\sdk\platforms\android-35") { $env:ANDROID_HOME = Join-Path $base 'sdk' }
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:ANDROID_HOME\cmdline-tools\latest\bin;$env:Path"
