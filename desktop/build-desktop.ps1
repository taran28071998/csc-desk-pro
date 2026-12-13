$ErrorActionPreference = 'Stop'

$repo = 'C:\Users\IT\.gemini\antigravity\scratch\cyber-cafe-webapp'
$desk = Join-Path $repo 'desktop'
$srcDir = Join-Path $desk 'src'
$vendorDir = Join-Path $desk 'vendor-tools'
$distDir = Join-Path $desk 'dist'
$stageDir = Join-Path $desk 'stage_payload'

$csc32 = 'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe'
$csc64 = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path $csc32)) { throw "Missing 32-bit .NET Framework compiler: $csc32" }

if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stageDir, $distDir | Out-Null

# 0. Refresh XOR-obfuscated + SHA-256 verified PublicKey.cs from vendor_private.xml
$privXmlPath = Join-Path $vendorDir 'vendor_private.xml'
$rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider(2048)
$rsa.FromXmlString([System.IO.File]::ReadAllText($privXmlPath))
$pubXml = $rsa.ToXmlString($false)
$rsa.Dispose()

$pubBytes = [System.Text.Encoding]::UTF8.GetBytes($pubXml)
$sha = [System.Security.Cryptography.SHA256]::Create()
$pubHash = [BitConverter]::ToString($sha.ComputeHash($pubBytes)).Replace('-', '')
$sha.Dispose()

$mask = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($mask)
$rng.Dispose()

$encBytes = New-Object byte[] $pubBytes.Length
for ($i = 0; $i -lt $pubBytes.Length; $i++) {
  $encBytes[$i] = $pubBytes[$i] -bxor $mask[$i % $mask.Length]
}
$maskHex = ($mask | ForEach-Object { "0x$($_.ToString('X2'))" }) -join ','
$encHex = ($encBytes | ForEach-Object { "0x$($_.ToString('X2'))" }) -join ','

$pubCs = @"
using System;
using System.Security.Cryptography;
using System.Text;

namespace CyberCafeStudio {
  internal static class VendorPublicKey {
    private static readonly byte[] Mask = new byte[] { $maskHex };
    private static readonly byte[] Enc = new byte[] { $encHex };
    private const string ExpectedSha256 = "$pubHash";

    public static string GetVerifiedXml() {
      byte[] raw = new byte[Enc.Length];
      for (int i = 0; i < Enc.Length; i++) raw[i] = (byte)(Enc[i] ^ Mask[i % Mask.Length]);
      using (var sha = SHA256.Create()) {
        string actual = BitConverter.ToString(sha.ComputeHash(raw)).Replace("-", "");
        if (!string.Equals(actual, ExpectedSha256, StringComparison.OrdinalIgnoreCase)) return null;
      }
      return Encoding.UTF8.GetString(raw);
    }
  }
}
"@
[System.IO.File]::WriteAllText((Join-Path $srcDir 'PublicKey.cs'), $pubCs, [System.Text.Encoding]::UTF8)

# 1. Stage web assets -> pack encrypted/embedded www.zip inside CyberCafeStudio.exe (zero loose www folder on client disk)
$wwwTemp = Join-Path $desk 'www_temp'
if (Test-Path $wwwTemp) { Remove-Item $wwwTemp -Recurse -Force }
New-Item -ItemType Directory -Force -Path $wwwTemp | Out-Null
foreach ($f in @('index.html', 'manifest.webmanifest', 'sw.js')) {
  Copy-Item -Force (Join-Path $repo $f) (Join-Path $wwwTemp $f)
}
foreach ($d in @('assets', 'styles', 'src', 'vendor')) {
  Copy-Item -Recurse -Force (Join-Path $repo $d) (Join-Path $wwwTemp $d)
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$wwwZip = Join-Path $desk 'www.zip'
if (Test-Path $wwwZip) { Remove-Item $wwwZip -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory($wwwTemp, $wwwZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)
Remove-Item $wwwTemp -Recurse -Force

$studioExe = Join-Path $stageDir 'CyberCafeStudio.exe'
$uninstExe = Join-Path $stageDir 'Uninstall.exe'
$keygenExe = Join-Path $vendorDir 'CyberCafeKeygen.exe'
$appIco = Join-Path $srcDir 'app.ico'
$logoPng = Join-Path $repo 'assets\csc-desk-pro-192.png'

Write-Host '1. Compiling CyberCafeStudio.exe (with embedded www.zip RAM bundle & XOR-protected RSA key)...'
& $csc32 /nologo /target:winexe /platform:x86 /optimize+ `
  "/out:$studioExe" `
  "/win32icon:$appIco" `
  "/resource:$logoPng,logo.png" `
  "/resource:$wwwZip,www.zip" `
  "/reference:System.dll,System.Data.dll,System.Drawing.dll,System.IO.Compression.dll,System.Management.dll,System.Security.dll,System.Web.Extensions.dll,System.Windows.Forms.dll,System.Xml.dll" `
  (Join-Path $srcDir 'PublicKey.cs') `
  (Join-Path $srcDir 'LicenseCrypto.cs') `
  (Join-Path $srcDir 'AccessDb.cs') `
  (Join-Path $srcDir 'CyberCafeStudio.cs')
if ($LASTEXITCODE -ne 0) { throw 'Failed compiling CyberCafeStudio.exe' }
Remove-Item $wwwZip -Force -ErrorAction SilentlyContinue

Write-Host '2. Compiling Uninstall.exe...'
& $csc32 /nologo /target:winexe /platform:x86 /optimize+ `
  "/out:$uninstExe" `
  "/win32icon:$appIco" `
  "/reference:System.dll,System.Windows.Forms.dll" `
  (Join-Path $srcDir 'Uninstaller.cs')
if ($LASTEXITCODE -ne 0) { throw 'Failed compiling Uninstall.exe' }

Write-Host '3. Compiling Vendor License Keygen (vendor-tools\CyberCafeKeygen.exe)...'
& $csc64 /nologo /target:winexe /platform:x64 /optimize+ `
  "/out:$keygenExe" `
  "/win32icon:$appIco" `
  "/resource:$privXmlPath,vendor_private.xml" `
  "/reference:System.dll,System.Drawing.dll,System.Web.Extensions.dll,System.Windows.Forms.dll" `
  (Join-Path $vendorDir 'CyberCafeKeygen.cs')
if ($LASTEXITCODE -ne 0) { throw 'Failed compiling CyberCafeKeygen.exe' }

Write-Host '4. Packing payload.zip & compiling CyberCafeStudioSetup.exe...'
$payloadZip = Join-Path $desk 'payload.zip'
if (Test-Path $payloadZip) { Remove-Item $payloadZip -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $payloadZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

$setupExe = Join-Path $distDir 'CyberCafeStudioSetup.exe'
& $csc32 /nologo /target:winexe /platform:x86 /optimize+ `
  "/out:$setupExe" `
  "/win32icon:$appIco" `
  "/resource:$payloadZip,payload.zip" `
  "/resource:$logoPng,logo.png" `
  "/reference:System.dll,System.Drawing.dll,System.IO.Compression.FileSystem.dll,System.Windows.Forms.dll" `
  (Join-Path $srcDir 'SetupWizard.cs')
if ($LASTEXITCODE -ne 0) { throw 'Failed compiling CyberCafeStudioSetup.exe' }

Remove-Item $payloadZip -Force -ErrorAction SilentlyContinue

# 5. Generate SHA-256 release verification file & Release Notes in dist\
$setupSha = (Get-FileHash -Path $setupExe -Algorithm SHA256).Hash
$studioSha = (Get-FileHash -Path $studioExe -Algorithm SHA256).Hash
$shaTxt = @"
CSC Desk Pro v1.2.0 — Release Checksums (SHA-256)
Generated: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')
Publisher: Intellectual Technology (intellectualtechnology.in)

CyberCafeStudioSetup.exe : $setupSha
CyberCafeStudio.exe      : $studioSha
"@
[System.IO.File]::WriteAllText((Join-Path $distDir 'CyberCafeStudioSetup.sha256.txt'), $shaTxt, [System.Text.Encoding]::UTF8)

$relNotes = @"
CSC Desk Pro v1.2.0 — Official Release Notes
© 2026 Intellectual Technology (intellectualtechnology.in). All Rights Reserved.
Support & Licensing: M. 9803721979

Highlights in v1.2.0:
- Smart In-Place Upgrade Setup: Automatically detects existing installations, closes running instances safely, preserves MS Access DB (.mdb), invoices, rate cards, custom templates & license keys.
- Single-Instance Wake & Recovery: Re-opening CSC Desk Pro brings up the running window smoothly; unhandled errors log cleanly to %LocalAppData%\CSCDeskPro\Logs\app.log.
- Daily Counter Summary & Khata Tracking: Live Cash, UPI/Card, and Pending Due totals on Home & Billing, plus Cash Return Change calculator, 1-click WhatsApp bill share, and Excel CSV export.
- Quick Command Launcher: Press Ctrl+K anywhere to search & launch any tool (Alt+H Home, Alt+B New Bill, Alt+S Settings).
- Security & Piracy Protection: Embedded RAM-served web bundle (www.zip), XOR+SHA-256 verified RSA-2048 public key, locked licensed shop profile, and silent IT installer flags (/SILENT /NOLAUNCH /DIR=... /DBDIR=...).
"@
[System.IO.File]::WriteAllText((Join-Path $distDir 'RELEASE_NOTES.txt'), $relNotes, [System.Text.Encoding]::UTF8)

Get-Item $setupExe, (Join-Path $distDir 'CyberCafeStudioSetup.sha256.txt'), (Join-Path $distDir 'RELEASE_NOTES.txt'), $studioExe, $uninstExe, $keygenExe | Select-Object Name, Length, FullName
