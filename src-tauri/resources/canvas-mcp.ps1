param(
  [switch]$Dev,
  [switch]$ReleaseGate
)

$ErrorActionPreference = 'Stop'

# Ensure UTF-8 (no BOM) on stdio so JSON-RPC messages with CJK text are always valid UTF-8.
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$DEFAULT_INSTRUCTIONS = "空界 Canvas MCP 仅读写当前已打开的画布（不跨项目、不切页）。先调 pingGateway / readGraph 看精简结构，按需查 listModels / listPresets / listSkills。runNode / runFrom / runGroup 异步返回 started，勿重发。轮询用 readGraph 看 hasOutput 与 naturalWidth×naturalHeight；批量出图仅用 readImage 抽检 2–3 张。"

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
          serverInfo = @{ name = 'kongjie-canvas'; version = '0.1.10' }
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
        $idempotencyKey = if ($metaKey) { [string]$metaKey } else { "mcp:$($request.id)" }
        $response = Invoke-GatewayAction -Name $name -Arguments $arguments -IdempotencyKey $idempotencyKey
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
            @{ type = 'text'; text = (@{ ok = $true; result = $meta } | ConvertTo-Json -Depth 32) },
            @{ type = 'image'; data = $imgData; mimeType = $imgMime }
          )
        } else {
          $contentBlocks = @(@{
            type = 'text'
            text = ($response | ConvertTo-Json -Depth 64)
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
