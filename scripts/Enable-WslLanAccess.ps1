#Requires -RunAsAdministrator

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$WindowsLanAddress,

    [ValidateRange(1, 65535)]
    [int]$Port = 3000,

    [switch]$Remove
)

$parsedAddress = $null
if (-not [System.Net.IPAddress]::TryParse($WindowsLanAddress, [ref]$parsedAddress) -or
    $parsedAddress.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) {
    throw "WindowsLanAddress must be an IPv4 address."
}

$addressBytes = $parsedAddress.GetAddressBytes()
$isPrivateAddress = $addressBytes[0] -eq 10 -or
    ($addressBytes[0] -eq 172 -and $addressBytes[1] -ge 16 -and $addressBytes[1] -le 31) -or
    ($addressBytes[0] -eq 192 -and $addressBytes[1] -eq 168)
if (-not $isPrivateAddress) {
    throw "WindowsLanAddress must be a private IPv4 address."
}

$ruleName = "Sombra-WSL-LAN-$Port"
$existingMapping = & netsh.exe interface portproxy show v4tov4
if ($LASTEXITCODE -ne 0) {
    throw "Could not read the Windows port-proxy configuration."
}

$mappingPattern = '^\s*' + [regex]::Escape($WindowsLanAddress) + '\s+' + $Port + '\s+'
$mappingExists = ($existingMapping -join "`n") -match $mappingPattern

if ($Remove) {
    if ($mappingExists) {
        & netsh.exe interface portproxy delete v4tov4 listenaddress=$WindowsLanAddress listenport=$Port
        if ($LASTEXITCODE -ne 0) {
            throw "Could not remove the Windows port-proxy mapping."
        }
    }

    Remove-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
    Write-Output "Removed Sombra LAN forwarding for $WindowsLanAddress`:$Port."
    return
}

$assignedAddress = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $WindowsLanAddress -ErrorAction SilentlyContinue |
    Where-Object { $_.AddressState -eq "Preferred" }
if (-not $assignedAddress) {
    throw "WindowsLanAddress $WindowsLanAddress is not assigned to this computer. Use the Wi-Fi or Ethernet IPv4 address shown by ipconfig, not the WSL address."
}

$wslOutput = & wsl.exe --exec sh -lc "ip -4 -o addr show dev eth0"
if ($LASTEXITCODE -ne 0) {
    throw "Could not find the WSL eth0 interface. Confirm that your WSL distribution is running."
}

$wslAddressMatch = [regex]::Match(($wslOutput -join "`n"), '\binet\s+((?:\d{1,3}\.){3}\d{1,3})/')
if (-not $wslAddressMatch.Success) {
    throw "Could not determine the WSL IPv4 address on eth0."
}
$wslAddress = $wslAddressMatch.Groups[1].Value

if ($mappingExists) {
    & netsh.exe interface portproxy delete v4tov4 listenaddress=$WindowsLanAddress listenport=$Port
    if ($LASTEXITCODE -ne 0) {
        throw "Could not replace the existing Windows port-proxy mapping."
    }
}

& netsh.exe interface portproxy add v4tov4 listenaddress=$WindowsLanAddress listenport=$Port connectaddress=$wslAddress connectport=$Port
if ($LASTEXITCODE -ne 0) {
    throw "Could not add the Windows port-proxy mapping."
}

Remove-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
New-NetFirewallRule `
    -Name $ruleName `
    -DisplayName "Sombra WSL LAN TCP $Port" `
    -Direction Inbound `
    -Action Allow `
    -Protocol TCP `
    -LocalPort $Port `
    -LocalAddress $WindowsLanAddress `
    -Profile Private | Out-Null

Write-Output "Forwarding $WindowsLanAddress`:$Port to WSL $wslAddress`:$Port."
Write-Output "On other devices, open http://$WindowsLanAddress`:$Port."
