param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-p]{32}$')][string]$ExtensionId,
    [ValidateSet('Chrome', 'Edge')][string]$Browser = 'Chrome'
)
$ErrorActionPreference = 'Stop'
$uvisName = 'com.samsung_shuttle.uvis_verify'
$uvisPython = (Get-Command python -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
& $uvisPython -B -c 'import uiautomator2'
if ($LASTEXITCODE -ne 0) { throw 'This Python installation needs uiautomator2.' }
Get-Command adb -CommandType Application -ErrorAction Stop | Out-Null

$uvisExe = Join-Path $PSScriptRoot 'uvis-verify.exe'
if (-not (Test-Path -LiteralPath $uvisExe)) {
    Add-Type -Path (Join-Path $PSScriptRoot 'launcher.cs') -OutputAssembly $uvisExe -OutputType ConsoleApplication
}
$uvisManifest = Join-Path $PSScriptRoot ("$uvisName.$Browser.json")
$uvisConfig = @{
    name = $uvisName
    description = 'Local UVIS BUS screen navigation'
    type = 'stdio'
    path = $uvisExe
    allowed_origins = @("chrome-extension://$ExtensionId/")
}
$uvisEncoding = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'python-path.txt'), $uvisPython, $uvisEncoding)
[IO.File]::WriteAllText($uvisManifest, ($uvisConfig | ConvertTo-Json), $uvisEncoding)
$uvisVendor = if ($Browser -eq 'Chrome') { 'Google\Chrome' } else { 'Microsoft\Edge' }
$uvisRegistry = "HKCU\Software\$uvisVendor\NativeMessagingHosts\$uvisName"
& reg.exe add $uvisRegistry /ve /t REG_SZ /d $uvisManifest /f
if ($LASTEXITCODE -ne 0) { throw 'Native messaging registration failed.' }
