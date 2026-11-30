# Registers (or removes) the scheduled task that runs NovaDesk's input helper with
# the highest privileges, so remote control works in admin windows (Task Manager etc.)
# without a UAC prompt every time. Run by the installer/uninstaller.
param([string]$Exe, [switch]$Remove)
$ErrorActionPreference = 'Stop'
$name = 'InputHelper'
$folder = '\NovaDesk\'
try {
  Unregister-ScheduledTask -TaskName $name -TaskPath $folder -Confirm:$false -ErrorAction SilentlyContinue
  if ($Remove) { exit 0 }
  # The signed-in user (the installer may be elevated with another admin account).
  $user = (Get-CimInstance Win32_ComputerSystem).UserName
  if (-not $user) { $user = "$env:USERDOMAIN\$env:USERNAME" }
  $action = New-ScheduledTaskAction -Execute $Exe -Argument '--input-helper'
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -Priority 4
  Register-ScheduledTask -TaskName $name -TaskPath $folder -Action $action -Principal $principal -Settings $settings -Force | Out-Null
  exit 0
} catch {
  Write-Output $_.Exception.Message
  exit 1
}
