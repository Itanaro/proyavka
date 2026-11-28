# Proyavka bridge firewall fix (called by "Razreshit most v brandmauere.bat", runs as admin). ASCII only.
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$rep = Join-Path $here 'firewall-report.txt'
$out = @()
$out += "=== " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
$out += "Network profiles:"
$out += (Get-NetConnectionProfile | ForEach-Object { "  $($_.InterfaceAlias): $($_.NetworkCategory)" })
# 1. Block rules for the bridge's python win over any allow rule - remove them (only ours, from stable-diffusion-portable)
$removed = 0
Get-NetFirewallRule -Direction Inbound -Action Block -ErrorAction SilentlyContinue | ForEach-Object {
  $app = ($_ | Get-NetFirewallApplicationFilter).Program
  if ($app -and $app -like '*stable-diffusion-portable*python*') {
    $out += "  removed BLOCK rule: $($_.DisplayName) -> $app"
    Remove-NetFirewallRule -Name $_.Name; $removed++
  }
}
$out += "Block rules removed: $removed"
# 2. Allow port 7861 from home network and Tailscale
Remove-NetFirewallRule -DisplayName 'Proyavka bridge 7861' -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName 'Proyavka bridge 7861' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 7861 -RemoteAddress LocalSubnet,100.64.0.0/10 -Profile Any | Out-Null
$ok = Get-NetFirewallRule -DisplayName 'Proyavka bridge 7861' -ErrorAction SilentlyContinue
$out += "Allow rule 7861: " + $(if ($ok) { "OK, enabled=$($ok.Enabled)" } else { "FAILED" })
# 3. Is the bridge listening?
$l = Get-NetTCPConnection -LocalPort 7861 -State Listen -ErrorAction SilentlyContinue
$out += "Bridge listening on 7861: " + $(if ($l) { ($l | ForEach-Object { "$($_.LocalAddress) pid $($_.OwningProcess)" }) -join ', ' } else { "NO - bridge is not running" })
$out += ""
Add-Content -Path $rep -Value $out -Encoding UTF8
$out | ForEach-Object { Write-Host $_ }
