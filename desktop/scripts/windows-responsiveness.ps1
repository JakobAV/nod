param([int]$ProcessId, [int]$DurationMs)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'Use a disposable GitHub Windows runner.'
}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
$process = Get-Process -Id $ProcessId
if ($process.ProcessName -ne 'nod') { throw 'Expected the launched Nod process.' }
$descendants = [System.Windows.Automation.TreeScope]::Descendants
$invoke = [System.Windows.Automation.InvokePattern]::Pattern
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
function Named($name) {
  [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $name)
}
function Search-Field {
  try {
    $field = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($field -and $field.Current.ProcessId -eq $ProcessId -and $field.Current.Name -eq 'Search messages') {
      return $field
    }
  } catch [System.Windows.Automation.ElementNotAvailableException] {
  }
  $null
}
function Search-Dialog($field) {
  $node = $field
  while ($node) {
    try {
      if ($node.Current.Name -eq 'Search chat') { return $node }
      if ($node.Equals($window)) { return $null }
      $node = $walker.GetParent($node)
    } catch [System.Windows.Automation.ElementNotAvailableException] {
      return $null
    }
  }
  $null
}
$search = Named 'Search chat'
$clear = Named 'Clear search'
$results = Named 'Search results'
do {
  Start-Sleep -Milliseconds 100
  $process.Refresh()
  if ($process.HasExited) { exit 2 }
  $handle = $process.MainWindowHandle
  if ($handle -eq [IntPtr]::Zero) { continue }
  try {
    $window = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
    $button = $window.FindFirst($descendants, $search)
  } catch [System.Windows.Automation.ElementNotAvailableException] {
    continue
  }
} until ($button -and $button.Current.IsEnabled -and -not $button.Current.IsOffscreen)
$button.GetCurrentPattern($invoke).Invoke()
do {
  Start-Sleep -Milliseconds 25
  $process.Refresh()
  if ($process.HasExited) { exit 2 }
  $field = Search-Field
  if (-not $field) { continue }
  $dialog = Search-Dialog $field
  $scope = if ($dialog) { $dialog } else { $window }
  try {
    $ready = $scope.FindFirst($descendants, $results)
  } catch [System.Windows.Automation.ElementNotAvailableException] {
    $ready = $null
  }
} until ($ready -and (Search-Field))
function Find-Clear {
  try {
    $scope.FindFirst($descendants, $clear)
  } catch [System.Windows.Automation.ElementNotAvailableException] {
    $null
  }
}
$warmed = $false
while (-not $warmed) {
  $process.Refresh()
  if ($process.HasExited) { exit 2 }
  if (-not (Search-Field)) {
    Start-Sleep -Milliseconds 25
    continue
  }
  [System.Windows.Forms.SendKeys]::SendWait('7')
  $reset = $null
  for ($attempt = 0; $attempt -lt 20 -and -not $reset; $attempt++) {
    Start-Sleep -Milliseconds 25
    $reset = Find-Clear
  }
  if (-not $reset) { continue }
  try {
    $reset.GetCurrentPattern($invoke).Invoke()
  } catch [System.Windows.Automation.ElementNotAvailableException] {
    continue
  }
  do {
    Start-Sleep -Milliseconds 25
    $process.Refresh()
    if ($process.HasExited) { exit 2 }
  } while ((Find-Clear) -or -not (Search-Field))
  $warmed = $true
}
$clock = [Diagnostics.Stopwatch]::StartNew()
[Console]::WriteLine(0)
do {
  if (-not (Search-Field)) { exit 3 }
  [System.Windows.Forms.SendKeys]::SendWait('7')
  do {
    Start-Sleep -Milliseconds 25
    $process.Refresh()
    if ($process.HasExited) { exit 2 }
    $reset = Find-Clear
    if (-not $reset -and -not (Search-Field)) { exit 3 }
  } until ($reset)
  [Console]::WriteLine($clock.ElapsedMilliseconds)
  Start-Sleep -Milliseconds 150
  $reset.GetCurrentPattern($invoke).Invoke()
  do {
    Start-Sleep -Milliseconds 25
    $process.Refresh()
    if ($process.HasExited) { exit 2 }
  } while ((Find-Clear) -or -not (Search-Field))
  $last = $clock.ElapsedMilliseconds
  [Console]::WriteLine($last)
  if ($last -ge $DurationMs) { break }
  Start-Sleep -Milliseconds 150
} while ($true)
