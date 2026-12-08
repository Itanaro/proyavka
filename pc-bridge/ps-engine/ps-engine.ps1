# «Фотошоп для заливки»: запускает Фотошоп на втором рабочем столе Windows, чтобы он работал для Проявки и не мешал глазам.
# Если установлен Photoshop (Beta) — берётся он (отдельно от рабочего Фотошопа); иначе обычный. -Stop — закрыть его.
param([switch]$Stop, [switch]$Quiet, [switch]$Show, [switch]$Hide)  # -Show / -Hide: перенести Фотошоп к ней на стол и обратно  # -Quiet: без окошек-сообщений (так зовёт пульт Стейбла, он сам показывает состояние)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $here 'ps-engine.log'
$shownF = Join-Path $here 'ps-engine.shown'  # есть — Фотошоп показан у неё на столе кнопкой «показать», сторож его не прячет
$watchF = Join-Path $here 'ps-engine.watch'  # PID работающего сторожа (чтобы не было двух)
$mark = Join-Path $here 'ps-engine.desk'   # номер рабочего стола, который сделал этот скрипт (его и убираем при выключении)
function L($m) { Add-Content -Path $log -Value ((Get-Date -Format 'dd.MM HH:mm:ss') + '  ' + $m) -Encoding UTF8 }
function Say($m, $err) {
  if ($Quiet) { return }
  Add-Type -AssemblyName System.Windows.Forms
  [void][System.Windows.Forms.MessageBox]::Show($m, 'Фотошоп для заливки', 'OK', $(if ($err) { 'Error' } else { 'Information' }))
}
try {
  Add-Type @"
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
[ComImport, Guid("56FDF342-FD6D-11d0-958A-006097C9A090"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ITaskbarList { void HrInit(); void AddTab(IntPtr h); void DeleteTab(IntPtr h); void ActivateTab(IntPtr h); void SetActiveAlt(IntPtr h); }
[ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090")] class CTaskbarList {}
[ComImport, Guid("a5cd92ff-29be-454c-8d04-d82879fb3f1b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVDM { [PreserveSig] int IsWindowOnCurrentVirtualDesktop(IntPtr h, out int on); [PreserveSig] int GetWindowDesktopId(IntPtr h, out Guid id); [PreserveSig] int MoveWindowToDesktop(IntPtr h, ref Guid id); }
[ComImport, Guid("aa509086-5ca9-4c25-8f95-589d3c07b48a")] class CVDM {}
public static class PsW {
  static ITaskbarList tb; static IVDM vdm;
  public static string Err = "";   // последняя ошибка COM — пишем в журнал
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWL(IntPtr h, int i);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWL(IntPtr h, int i, IntPtr v);
  // без кнопки на панели задач: стиль «служебное окно» + убрать кнопку, если уже есть
  public static void NoTab(IntPtr h, bool off) {
    try {
      if (tb == null) { tb = (ITaskbarList)new CTaskbarList(); tb.HrInit(); }
      long ex = GetWL(h, -20).ToInt64();
      long nx = off ? ((ex | 0x80L) & ~0x40000L) : (ex & ~0x80L);
      if (nx != ex) SetWL(h, -20, new IntPtr(nx));
      if (off) tb.DeleteTab(h); else tb.AddTab(h);
    } catch (Exception e) { Err = "панель задач: " + e.Message; }
  }
  // смена стиля доходит до панели задач, только если окно спрятать и показать заново
  public static void Bury(IntPtr h) { NoTab(h, true); ShowWindow(h, 0); ShowWindow(h, 8); NoTab(h, true); }
  public static void Unbury(IntPtr h) { NoTab(h, false); ShowWindow(h, 0); ShowWindow(h, 5); NoTab(h, false); }
  // 1 — окно на столе, который она видит; 0 — нет; -1 — не удалось узнать (тогда спрашиваем модуль VirtualDesktop)
  public static int OnCurrent(IntPtr h) {
    try { if (vdm == null) vdm = (IVDM)new CVDM(); int on; int hr = vdm.IsWindowOnCurrentVirtualDesktop(h, out on); if (hr != 0) { Err = "стол: 0x" + hr.ToString("X"); return -1; } return on != 0 ? 1 : 0; }
    catch (Exception e) { Err = "стол: " + e.Message; return -1; }
  }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [StructLayout(LayoutKind.Sequential)] struct FWI { public uint cb; public IntPtr h; public uint f; public uint n; public uint t; }
  [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FWI i);
  public static IntPtr Root(IntPtr h) { var r = GetAncestor(h, 3); return r == IntPtr.Zero ? h : r; }
  public static void NoFlash(IntPtr h) { var i = new FWI(); i.cb = (uint)Marshal.SizeOf(typeof(FWI)); i.h = h; i.f = 0; FlashWindowEx(ref i); }
  public static List<IntPtr> All(int pid) { var r = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == (uint)pid && IsWindowVisible(h)) r.Add(h); return true; }, IntPtr.Zero);
    return r; }
  public static List<IntPtr> Of(int pid) { var r = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == (uint)pid && IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero) r.Add(h); return true; }, IntPtr.Zero);
    return r; }
}
"@

  # где Фотошоп: сначала Beta, потом обычный (самый новый)
  $cands = @()
  foreach ($root in @($env:ProgramFiles, 'C:\Program Files', 'D:\Program Files', 'D:\Adobe', 'C:\Adobe')) {
    if ($root -and (Test-Path $root)) {
      $cands += Get-ChildItem -Path $root -Directory -Filter 'Adobe Photoshop*' -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'Photoshop.exe' } | Where-Object { Test-Path $_ }
      $ad = Join-Path $root 'Adobe'
      if (Test-Path $ad) { $cands += Get-ChildItem -Path $ad -Directory -Filter 'Adobe Photoshop*' -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'Photoshop.exe' } | Where-Object { Test-Path $_ } }
    }
  }
  try { $ap = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Photoshop.exe' -ErrorAction Stop).'(default)'; if ($ap -and (Test-Path $ap)) { $cands += $ap } } catch {}
  $cands = $cands | Select-Object -Unique
  $beta = $cands | Where-Object { $_ -match 'Beta' } | Select-Object -First 1
  $exe = if ($beta) { $beta } else { $cands | Where-Object { $_ -notmatch 'Beta' } | Sort-Object -Descending | Select-Object -First 1 }
  if (-not $exe) { L 'не нашла Photoshop.exe'; Say 'Не нашла Фотошоп на компьютере. Напиши Claude, где он установлен.' $true; exit 1 }
  L ('Фотошоп: ' + $exe)

  # ярлык на рабочем столе (один раз; с пультом не нужен)
  if (-not $Quiet) { try {
    $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Фотошоп для заливки.lnk'
    $bat = Join-Path (Split-Path -Parent (Split-Path -Parent $here)) 'Фотошоп для заливки.bat'
    if (-not (Test-Path $lnk) -and (Test-Path $bat)) {
      $sh = New-Object -ComObject WScript.Shell; $s = $sh.CreateShortcut($lnk)
      $s.TargetPath = $bat; $s.WorkingDirectory = Split-Path -Parent $bat; $s.IconLocation = $exe + ',0'; $s.WindowStyle = 7
      $s.Description = 'Фотошоп для заливки из Проявки — на втором рабочем столе'; $s.Save(); L 'ярлык на рабочем столе готов'
    }
    $lnk2 = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Выключить Фотошоп для заливки.lnk'
    $bat2 = Join-Path (Split-Path -Parent (Split-Path -Parent $here)) 'Выключить Фотошоп для заливки.bat'
    if (-not (Test-Path $lnk2) -and (Test-Path $bat2)) {
      $sh = New-Object -ComObject WScript.Shell; $s = $sh.CreateShortcut($lnk2)
      $s.TargetPath = $bat2; $s.WorkingDirectory = Split-Path -Parent $bat2; $s.IconLocation = 'shell32.dll,27'; $s.WindowStyle = 7
      $s.Description = 'Закрыть Фотошоп для заливки'; $s.Save(); L 'ярлык выключения готов'
    }
  } catch { L ('ярлык: ' + $_.Exception.Message) } }

  $running = Get-Process -Name Photoshop -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Select-Object -First 1
  if ($Show -or $Hide) {
    if (-not $running) { L 'показывать нечего — Фотошоп не запущен'; exit 3 }
    Import-Module VirtualDesktop
    $cur = Get-CurrentDesktop
    if ($Show) {
      foreach ($h in [PsW]::Of($running.Id)) {
        try { Move-Window -Desktop $cur -Hwnd $h | Out-Null } catch {}
        [PsW]::Unbury($h)
        [void][PsW]::ShowWindow($h, $(if ([PsW]::IsIconic($h)) { 9 } else { 5 }))
      }
      $main = $running.MainWindowHandle
      if ($main -ne [IntPtr]::Zero) {
        [PsW]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [PsW]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)  # Alt — иначе Windows не отдаст фокус
        [void][PsW]::SetForegroundWindow($main); [void][PsW]::BringWindowToTop($main)
      }
      Set-Content -Path $shownF -Value 1
      L 'показала Фотошоп на её столе'
    } else {
      $i = Get-DesktopIndex -Desktop $cur
      if ((Get-DesktopCount) -lt 2) { [void](New-Desktop); Set-Content -Path $mark -Value ((Get-DesktopCount) - 1) }
      $d2 = Get-Desktop -Index $(if ($i -eq 1) { 0 } else { 1 })
      foreach ($h in [PsW]::Of($running.Id)) { [PsW]::Bury($h); try { Move-Window -Desktop $d2 -Hwnd $h | Out-Null } catch {} }  # после скрыть/показать Windows кладёт окно на текущий стол — переносим уже потом
      if (Test-Path $shownF) { Remove-Item $shownF -Force }
      L 'спрятала Фотошоп на второй стол'
    }
    exit 0
  }
  if ($Stop) {
    if ($running) {
      # сначала плагин закрывает все документы без сохранения (через мост) — тогда Фотошоп не спросит «Сохранить?»
      try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:7862/psfill/closeall' -Method Post -TimeoutSec 3; if ($r.ps) { Start-Sleep -Seconds 4; L 'плагин закрыл документы' } } catch { L ('мост не ответил: ' + $_.Exception.Message) }
      foreach ($h in [PsW]::Of($running.Id)) { [void][PsW]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }  # WM_CLOSE, как крестик
      L 'попросила Фотошоп закрыться'
      if (-not $running.WaitForExit(60000)) {  # Фотошоп 2027 закрывается небыстро (синхронизация, плагины) — 20 с мало
        # обычно это «Сохранить изменения?» над временным документом заливки. Этот Фотошоп — только движок,
        # своих работ Алиса в нём не держит (07.12: «основной вообще не хочу использовать») — закрываем принудительно
        L 'не закрылся за 60 с — закрываю принудительно'
        try { Stop-Process -Id $running.Id -Force; [void]$running.WaitForExit(15000) } catch { L ('не вышло: ' + $_.Exception.Message) }
        if (-not $running.HasExited) { Say 'Фотошоп не закрылся. Загляни на второй рабочий стол.' $false; exit 2 }
      }
    } else { L 'закрывать нечего'; Say 'Фотошоп для заливки и так выключен.' $false }
    # второй рабочий стол убираем, если его сделал этот скрипт (окна с него Windows сама переносит на соседний)
    if (Test-Path $mark) {
      try {
        Import-Module VirtualDesktop
        $i = [int](Get-Content $mark -Raw)
        if ($i -ge 1 -and (Get-DesktopCount) -gt $i) { Remove-Desktop -Desktop (Get-Desktop -Index $i); L ('убрала рабочий стол ' + ($i + 1)) }
        Remove-Item $mark -Force
      } catch { L ('рабочий стол не убрался: ' + $_.Exception.Message) }
    }
    exit 0
  }

  # модуль для рабочих столов Windows (один раз ставится сам, для этого пользователя)
  if (-not (Get-Module -ListAvailable -Name VirtualDesktop)) {
    L 'ставлю модуль VirtualDesktop…'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    if (-not (Get-PackageProvider -ListAvailable -Name NuGet -ErrorAction SilentlyContinue)) { Install-PackageProvider -Name NuGet -MinimumVersion 2.8.5.201 -Scope CurrentUser -Force | Out-Null }
    Install-Module -Name VirtualDesktop -Scope CurrentUser -Force -AllowClobber
  }
  Import-Module VirtualDesktop
  if ((Get-DesktopCount) -lt 2) { [void](New-Desktop); Set-Content -Path $mark -Value ((Get-DesktopCount) - 1); L 'сделала второй рабочий стол' }
  $mine = Get-CurrentDesktop
  $d2 = Get-Desktop -Index 1
  if ((Get-DesktopIndex -Desktop $mine) -eq 1) { $d2 = Get-Desktop -Index 0 } # если ты сама сидишь на втором — Фотошоп на первый

  if (-not $running) {
    # «восстановленные» временные документы заливки (после принудительного закрытия) открываются с окнами
    # (профиль, сохранить?) и стопорят Фотошоп. Файлы восстановления не удаляем — переносим в папку рядом.
    try {
      $ver = Split-Path -Leaf (Split-Path -Parent $exe)          # «Adobe Photoshop 2027»
      $ar = Join-Path $env:APPDATA ('Adobe\' + $ver + '\AutoRecover')
      $old = Get-ChildItem -Path $ar -File -ErrorAction SilentlyContinue
      if ($old) {
        $dst = Join-Path $here ('autorecover-old\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
        New-Item -ItemType Directory -Path $dst -Force | Out-Null
        $old | Move-Item -Destination $dst -Force
        L ('файлы восстановления убраны в ' + $dst + ': ' + $old.Count)
      }
    } catch { L ('восстановление: ' + $_.Exception.Message) }
    L 'запускаю Фотошоп'
    $running = Start-Process -FilePath $exe -PassThru -WindowStyle Minimized
  }
  # 3 минуты: каждое новое окно Фотошопа (заставка, главное) — на второй стол; твой стол остаётся твоим
  $t0 = Get-Date; $moved = @{}
  while (((Get-Date) - $t0).TotalSeconds -lt 180) {
    $p = Get-Process -Id $running.Id -ErrorAction SilentlyContinue
    if (-not $p) { L 'Фотошоп закрылся'; break }
    foreach ($h in [PsW]::Of($running.Id)) {
      try {
        if (-not $moved.ContainsKey([string]$h)) { Move-Window -Desktop $d2 -Hwnd $h | Out-Null; $moved[[string]$h] = 1 }
        [PsW]::NoTab($h, $true)
        if ([PsW]::IsIconic($h)) { [void][PsW]::ShowWindow($h, 4) }  # развернуть там без фокуса: свёрнутый работает медленнее
      } catch {}
    }
    try { if ((Get-DesktopIndex -Desktop (Get-CurrentDesktop)) -ne (Get-DesktopIndex -Desktop $mine)) { Switch-Desktop -Desktop $mine } } catch {}
    if ($moved.Count -ge 1 -and ((Get-Date) - $t0).TotalSeconds -gt 40 -and $p.MainWindowTitle) { break }
    Start-Sleep -Milliseconds 700
  }
  L ('готово: окон перенесено ' + $moved.Count)

  # Сторож, пока Фотошоп работает. Новые окна Фотошопа (ход заливки, диалоги) Windows открывает на ТВОЁМ столе,
  # а мигающий значок (Фотошоп «просит внимания») виден на панели задач даже со второго стола — убираем и то и другое.
  try { $w = [int](Get-Content $watchF -Raw -ErrorAction Stop); if ($w -ne $PID -and (Get-Process -Id $w -ErrorAction SilentlyContinue)) { L 'сторож уже работает'; exit 0 } } catch {}
  Set-Content -Path $watchF -Value $PID
  if ($moved.Count -ge 1 -and (Test-Path $shownF)) { Remove-Item $shownF -Force }   # только что запущенный — спрятан
  L ('сторож запущен (PID ' + $PID + ')')
  $n = 0; $buried = @{}; $lastErr = ''
  $i2 = Get-DesktopIndex -Desktop $d2
  while ($true) {
    if (-not (Get-Process -Id $running.Id -ErrorAction SilentlyContinue)) { break }
    if (Test-Path $shownF) { $buried = @{} }   # показан — после «спрятать» прятать кнопку заново
    else {
      foreach ($h in [PsW]::All($running.Id)) {
        $r = [PsW]::Root($h)
        [PsW]::NoFlash($h)
        if (-not $buried.ContainsKey([string]$r)) { [PsW]::Bury($r); $buried[[string]$r] = 1 } else { [PsW]::NoTab($r, $true) }
        $oc = [PsW]::OnCurrent($r)
        if ($oc -lt 0) { try { $oc = $(if (Test-CurrentDesktop -Desktop (Get-DesktopFromWindow -Hwnd $r)) { 1 } else { 0 }) } catch { $oc = 0 } }
        if ($oc -eq 1) {   # окно на том столе, который она сейчас видит
          try {
            if ((Get-DesktopIndex -Desktop (Get-CurrentDesktop)) -ne $i2) { Move-Window -Desktop $d2 -Hwnd $r | Out-Null; $n++; if ($n -le 20) { L 'сторож: окно Фотошопа вылезло к тебе — убрала' } }
          } catch {}
        }
      }
    }
    if ([PsW]::Err -and [PsW]::Err -ne $lastErr) { $lastErr = [PsW]::Err; L ('сторож: ' + $lastErr) }
    Start-Sleep -Milliseconds 150
  }
  L 'сторож: Фотошоп закрыт'
  try { Remove-Item $watchF -Force } catch {}
} catch {
  L ('ошибка: ' + $_.Exception.Message)
  Say ('Не вышло: ' + $_.Exception.Message + "`n`nПодробности — ps-engine.log рядом с мостом.") $true
  exit 1
}
