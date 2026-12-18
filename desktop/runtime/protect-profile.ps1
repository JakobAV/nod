$ErrorActionPreference = 'Stop'
$folder = Get-Item -LiteralPath $env:NOD_PROFILE_PATH
$owner = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = New-Object System.Security.AccessControl.DirectorySecurity
if ($folder.GetAccessControl().GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $owner.Value) {
  $acl.SetOwner($owner)
}
$acl.SetAccessRuleProtection($true, $false)
foreach ($sid in @($owner, (New-Object System.Security.Principal.SecurityIdentifier 'S-1-5-18'), (New-Object System.Security.Principal.SecurityIdentifier 'S-1-5-32-544'))) {
  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
}
$folder.SetAccessControl($acl)
