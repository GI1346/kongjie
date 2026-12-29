param(
  [switch]$Dev,
  [switch]$ReleaseGate
)

$ErrorActionPreference = 'Stop'

# Ensure UTF-8 (no BOM) on stdio so JSON-RPC messages with CJK text are always valid UTF-8.
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$sessionId = [guid]::NewGuid().ToString('N')
$DEFAULT_INSTRUCTIONS = "仅当前画布。pingGateway 查权限，readGraph 查 lockedParams，仅覆盖指定参数。复用上游文案和图，只填额外要求。改已出图另建节点。多张用 count，一次 runNode 并发，勿重发。getRunStatus 默认等 45 秒。核对 hasOutput 和尺寸，批量 readImage 默认抽检 2–3 张。"

function Resolve-GatewayConfig {
  $envUrl = $env:QINGHUA_CANVAS_URL
  $envToken = $env:QINGHUA_CANVAS_TOKEN
  if ($envUrl -and $envToken) {
    return @{
      url = ([string]$envUrl).TrimEnd('/')
      headers = @{ Authorization = "Bearer $envToken" }
    }
  }
  $appData = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { [Environment]::GetFolderPath('LocalApplicationData') }
  $configName = if ($ReleaseGate) { 'canvas-gateway.release-gate.json' } elseif ($Dev) { 'canvas-gateway.dev.json' } else { 'canvas-gateway.json' }
  $configPath = Join-Path $appData "com.gi1346.kongjie\$configName"
  if (-not (Test-Path -LiteralPath $configPath)) {
    throw "Canvas gateway config not found: $configPath"
  }
  $config = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if (-not $config.url -or -not $config.token) {
    throw "Canvas gateway config is missing url/token: $configPath"
  }
  return @{
    url = ([string]$config.url).TrimEnd('/')
    headers = @{ Authorization = "Bearer $([string]$config.token)" }
  }
}

function Write-Rpc {
  param(
    $Id,
    $Result
  )
  $payload = [ordered]@{
    jsonrpc = '2.0'
    id = $Id
    result = $Result
  }
  [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 64))
  [Console]::Out.Flush()
}

function Write-RpcError {
  param(
    $Id,
    [int]$Code,
    [string]$Message,
    $Data = $null
  )
  $err = [ordered]@{
    code = [int]$Code
    message = [string]$Message
  }
  if ($null -ne $Data) {
    $err['data'] = $Data
  }
  $payload = [ordered]@{
    jsonrpc = '2.0'
    id = $Id
    error = $err
  }
  [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 32))
  [Console]::Out.Flush()
}

function Invoke-GatewayGet {
  param(
    [string]$Path,
    [int]$TimeoutSec = 35
  )
  $gw = Resolve-GatewayConfig
  Invoke-RestMethod -Uri "$($gw.url)$Path" -Headers $gw.headers -Method Get -TimeoutSec $TimeoutSec
}

function Invoke-GatewayAction {
  param(
    [string]$Name,
    $Arguments,
    [string]$IdempotencyKey
  )
  $gw = Resolve-GatewayConfig
  $body = [ordered]@{
    name = [string]$Name
    arguments = $Arguments
    idempotencyKey = [string]$IdempotencyKey
  } | ConvertTo-Json -Compress -Depth 64
  $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($body)
  Invoke-RestMethod -Uri "$($gw.url)/action" -Headers $gw.headers -Method Post -ContentType 'application/json; charset=utf-8' -Body $bodyBytes -TimeoutSec 35
}

function Resolve-WaitSec {
  param($CallArgs)
  $raw = $null
  if ($CallArgs -is [System.Collections.IDictionary]) {
    if ($CallArgs.Contains('waitSec')) { $raw = $CallArgs['waitSec'] }
  } elseif ($null -ne $CallArgs) {
    $prop = $CallArgs.PSObject.Properties['waitSec']
    if ($null -ne $prop) { $raw = $prop.Value }
  }
  if ($null -eq $raw -or ([string]$raw).Trim() -eq '') { return 45 }
  try {
    $num = [double]$raw
    if ([double]::IsNaN($num) -or [double]::IsInfinity($num)) { return 45 }
    $sec = [int][Math]::Floor($num)
    if ($sec -lt 0) { return 0 }
    if ($sec -gt 55) { return 55 }
    return $sec
  } catch {
    return 45
  }
}

function Resolve-PollIntervalMs {
  $raw = $env:KONGJIE_MCP_POLL_INTERVAL_MS
  if (-not $raw) { return 3000 }
  try {
    $ms = [int][Math]::Floor([double]$raw)
    if ($ms -lt 50) { return 50 }
    if ($ms -gt 10000) { return 10000 }
    return $ms
  } catch {
    return 3000
  }
}

function Test-HasActiveRunTasks {
  param(
    $Response,
    $CallArgs
  )
  if ($null -eq $Response -or $Response.ok -eq $false) { return $false }
  $res = $Response.result
  if ($null -eq $res -or $res.ok -eq $false) { return $false }
  $stateCount = 0
  if ($null -ne $res.states) {
    $props = @($res.states.PSObject.Properties)
    $stateCount = $props.Count
    foreach ($prop in $props) {
      $st = $prop.Value
      if ($null -ne $st -and ($st.kind -eq 'running' -or $st.kind -eq 'queued')) {
        return $true
      }
    }
  }
  $hasFilter = $false
  if ($null -ne $CallArgs) {
    if ($CallArgs.nodeId -and -not [string]::IsNullOrWhiteSpace([string]$CallArgs.nodeId)) { $hasFilter = $true }
    elseif ($CallArgs.groupId -and -not [string]::IsNullOrWhiteSpace([string]$CallArgs.groupId)) { $hasFilter = $true }
    elseif ($null -ne $CallArgs.nodeIds) {
      foreach ($nid in @($CallArgs.nodeIds)) {
        if ($nid -and -not [string]::IsNullOrWhiteSpace([string]$nid)) { $hasFilter = $true; break }
      }
    }
  }
  return (-not $hasFilter -and $res.isRunning -eq $true -and $stateCount -eq 0)
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $request = $null
  try {
    $request = $line | ConvertFrom-Json
    if ($request.jsonrpc -ne '2.0' -or $null -eq $request.id) { continue }

    switch ([string]$request.method) {
      'initialize' {
        $guide = $DEFAULT_INSTRUCTIONS
        try {
          $caps = Invoke-GatewayGet -Path '/capabilities' -TimeoutSec 3
          if ($caps -and $caps.result -and $caps.result.instructions) {
            $guide = [string]$caps.result.instructions
          }
        } catch {
          # Gateway not running or not ready yet: fall back to built-in instructions without failing initialize.
        }
        Write-Rpc -Id $request.id -Result ([ordered]@{
          protocolVersion = '2024-11-05'
          capabilities = @{ tools = @{} }
          serverInfo = @{ name = 'kongjie-canvas'; version = '0.1.15' }
          instructions = $guide
        })
      }
      'ping' {
        Write-Rpc -Id $request.id -Result @{}
      }
      'tools/list' {
        $capabilities = Invoke-GatewayGet -Path '/capabilities'
        Write-Rpc -Id $request.id -Result @{
          tools = @($capabilities.result.tools)
        }
      }
      'tools/call' {
        $name = [string]$request.params.name
        if ([string]::IsNullOrWhiteSpace($name)) { throw 'tools/call is missing a tool name' }
        $arguments = if ($null -eq $request.params.arguments) { @{} } else { $request.params.arguments }
        if ($name -eq 'importLocalAsset' -and $arguments.filePath -and -not $arguments.base64) {
          $fp = ([string]$arguments.filePath).Trim()
          if (-not (Test-Path -LiteralPath $fp -PathType Leaf)) {
            throw "Local asset file not found: $fp"
          }
          $bytes = [System.IO.File]::ReadAllBytes($fp)
          if ($bytes.Length -gt 67108864) {
            throw 'Local asset exceeds 64MB limit'
          }
          $nextArgs = [ordered]@{}
          foreach ($prop in $arguments.PSObject.Properties) { $nextArgs[$prop.Name] = $prop.Value }
          $nextArgs['base64'] = [Convert]::ToBase64String($bytes)
          $arguments = $nextArgs
        }
        $metaKey = $request.params._meta.idempotencyKey
        $idempotencyKey = if ($metaKey) { [string]$metaKey } else { "mcp:$($sessionId):$($request.id)" }
        if ($name -eq 'getRunStatus') {
          $waitSec = Resolve-WaitSec -CallArgs $arguments
          $pollIntervalMs = Resolve-PollIntervalMs
          $pollArgs = [ordered]@{}
          if ($arguments -is [System.Collections.IDictionary]) {
            foreach ($k in $arguments.Keys) {
              if ($k -ne 'waitSec') { $pollArgs[$k] = $arguments[$k] }
            }
          } elseif ($null -ne $arguments) {
            foreach ($prop in $arguments.PSObject.Properties) {
              if ($prop.Name -ne 'waitSec') { $pollArgs[$prop.Name] = $prop.Value }
            }
          }
          $deadline = [DateTimeOffset]::UtcNow.AddSeconds($waitSec)
          $response = Invoke-GatewayAction -Name $name -Arguments $pollArgs -IdempotencyKey ''
          while ($waitSec -gt 0 -and (Test-HasActiveRunTasks -Response $response -CallArgs $pollArgs)) {
            $remainingMs = [int][Math]::Floor(($deadline - [DateTimeOffset]::UtcNow).TotalMilliseconds)
            if ($remainingMs -le 0) { break }
            $sleepMs = [Math]::Min($pollIntervalMs, $remainingMs)
            Start-Sleep -Milliseconds $sleepMs
            $response = Invoke-GatewayAction -Name $name -Arguments $pollArgs -IdempotencyKey ''
          }
        } else {
          $response = Invoke-GatewayAction -Name $name -Arguments $arguments -IdempotencyKey $idempotencyKey
        }
        if ($response.ok -ne $false -and $null -ne $response.result -and $response.result.imageBase64) {
          $imgData = [string]$response.result.imageBase64
          $imgMime = if ($response.result.previewMime) { [string]$response.result.previewMime } elseif ($response.result.mime) { [string]$response.result.mime } else { 'image/jpeg' }
          $meta = [ordered]@{}
          foreach ($prop in $response.result.PSObject.Properties) {
            if ($prop.Name -ne 'imageBase64' -and $prop.Name -ne 'dataUrl') {
              $meta[$prop.Name] = $prop.Value
            }
          }
          $contentBlocks = @(
            @{ type = 'text'; text = (@{ ok = $true; result = $meta } | ConvertTo-Json -Compress -Depth 32) },
            @{ type = 'image'; data = $imgData; mimeType = $imgMime }
          )
        } else {
          $contentBlocks = @(@{
            type = 'text'
            text = ($response | ConvertTo-Json -Compress -Depth 64)
          })
        }
        Write-Rpc -Id $request.id -Result ([ordered]@{
          content = $contentBlocks
          isError = ($response.ok -eq $false)
        })
      }
      default {
        Write-RpcError -Id $request.id -Code (-32601) -Message "Unknown method: $($request.method)"
      }
    }
  } catch {
    $id = if ($null -ne $request) { $request.id } else { $null }
    Write-RpcError -Id $id -Code (-32000) -Message $_.Exception.Message
  }
}
