# №237: «Открывать PSD в Проявке» — регистрирует Проявку в Windows как программу для .psd (и для «Открыть с помощью» у картинок),
# затем открывает «Параметры → Приложения по умолчанию»: там найти .psd и выбрать «Проявка» (или ПКМ по PSD → «Открыть с помощью → Выбрать другое приложение → Всегда»). Сам выбор по умолчанию Windows разрешает
# сделать только человеку — программа может лишь встать в список. Всё пишется в раздел текущего пользователя (без прав администратора).
# Значок PSD — psd.ico рядом с программой (свой, с лапкой); нет его — значок от Фотошопа. Миниатюры — от Фотошопа.
param([string]$Exe = (Join-Path $PSScriptRoot 'Proyavka.exe'), [string]$Probe = (Join-Path $PSScriptRoot 'Проба.psd'), [switch]$NoDialog)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $Exe)) { Write-Host "Proyavka.exe not found: $Exe"; exit 1 }
$C = 'HKCU:\Software\Classes'
function K($p) { if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }; $p }
$cmd = '"' + $Exe + '" "%1"'

# что сейчас стоит у .psd (обычно Photoshop.Image.NN) — берём у него иконку и миниатюры
$psProg = $null
try { $psProg = (Get-ItemProperty 'Registry::HKEY_CLASSES_ROOT\.psd' -ErrorAction Stop).'(default)' } catch {}
if ($psProg -eq 'Proyavka.psd') { $psProg = $null }

$p = K "$C\Proyavka.psd"
Set-ItemProperty $p '(default)' 'Документ Photoshop'
Set-ItemProperty $p 'FriendlyTypeName' 'Документ Photoshop'
$icon = $null
$own = Join-Path $PSScriptRoot 'psd.ico'
if (Test-Path $own) { $icon = '"' + $own + '",0' }
if (-not $icon -and $psProg) { try { $icon = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\$psProg\DefaultIcon" -ErrorAction Stop).'(default)' } catch {} }
if (-not $icon) { $icon = '"' + $Exe + '",0' }
Set-ItemProperty (K "$p\DefaultIcon") '(default)' $icon
Set-ItemProperty (K "$p\shell\open\command") '(default)' $cmd
Set-ItemProperty (K "$p\shell\open") 'FriendlyAppName' 'Проявка'
if ($psProg -and (Test-Path "Registry::HKEY_CLASSES_ROOT\$psProg\ShellEx")) {
  try { Copy-Item "Registry::HKEY_CLASSES_ROOT\$psProg\ShellEx" "$p" -Recurse -Force } catch {}
}
New-ItemProperty (K "$C\.psd\OpenWithProgids") 'Proyavka.psd' -Value '' -PropertyType String -Force | Out-Null

# «Открыть с помощью» у PSD и картинок: Проявка в списке под своим именем
$a = K "$C\Applications\Proyavka.exe"
Set-ItemProperty $a 'FriendlyAppName' 'Проявка'
Set-ItemProperty (K "$a\shell\open\command") '(default)' $cmd
$st = K "$a\SupportedTypes"
foreach ($e in '.psd', '.png', '.jpg', '.jpeg', '.webp') { New-ItemProperty $st $e -Value '' -PropertyType String -Force | Out-Null }
Set-ItemProperty (K "$a\DefaultIcon") '(default)' ('"' + $Exe + '",0')

# сказать Проводнику, что привязки поменялись
Add-Type -Namespace W -Name S -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, int f, System.IntPtr a, System.IntPtr b);'
[W.S]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
Write-Host 'Proyavka registered for .psd'

$uc = $null
try { $uc = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.psd\UserChoice' -ErrorAction Stop).ProgId } catch {}
Write-Host ('Default for .psd now: ' + $(if ($uc) { $uc } else { '(not chosen)' }))
# окно «Открыть с помощью», открытое программой, Windows 11 показывает без кнопки «Всегда» — открываем «Приложения по умолчанию»
if (-not $NoDialog -and $uc -ne 'Proyavka.psd') { Start-Process 'ms-settings:defaultapps' }
