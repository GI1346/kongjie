import { describe, expect, it } from 'vitest'
import {
  codexMcpConfigText,
  normalizeCanvasMcpConfig,
  stripWindowsVerbatimPrefix,
} from './canvasMcpConfig'

describe('Canvas MCP harness config', () => {
  it('turns a stdio MCP JSON entry into Codex TOML without exposing a token', () => {
    expect(codexMcpConfigText({
      mcpServers: {
        'qinghua-canvas': {
          command: 'powershell.exe',
          args: ['-NoProfile', '-File', 'C:\\空界\\canvas-mcp.ps1', '-Dev'],
        },
      },
    })).toBe([
      '[mcp_servers.qinghua-canvas]',
      'command = "powershell.exe"',
      'args = ["-NoProfile", "-File", "C:\\\\空界\\\\canvas-mcp.ps1", "-Dev"]',
    ].join('\n'))
  })

  it('strips Windows extended verbatim prefixes (\\\\?\\D:\\... and \\\\?\\UNC\\...) in both JSON and Codex TOML', () => {
    expect(stripWindowsVerbatimPrefix('\\\\?\\D:\\Users\\demo\\resources\\canvas-mcp.ps1')).toBe(
      'D:\\Users\\demo\\resources\\canvas-mcp.ps1',
    )
    expect(stripWindowsVerbatimPrefix('\\\\?\\UNC\\fileserver\\share\\canvas-mcp.ps1')).toBe(
      '\\\\fileserver\\share\\canvas-mcp.ps1',
    )
    expect(stripWindowsVerbatimPrefix('D:\\normal\\canvas-mcp.ps1')).toBe(
      'D:\\normal\\canvas-mcp.ps1',
    )

    const rawConfig = {
      mcpServers: {
        'kongjie-canvas': {
          command: 'powershell.exe',
          args: [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            '\\\\?\\D:\\Codex\\空界画布\\resources\\canvas-mcp.ps1',
            '-Dev',
          ],
        },
      },
    }
    const jsonText = JSON.stringify(normalizeCanvasMcpConfig(rawConfig), null, 2)
    expect(jsonText).toContain('D:\\\\Codex\\\\空界画布\\\\resources\\\\canvas-mcp.ps1')
    expect(jsonText).not.toContain('\\\\?\\')

    const tomlText = codexMcpConfigText(rawConfig)
    expect(tomlText).toContain('"D:\\\\Codex\\\\空界画布\\\\resources\\\\canvas-mcp.ps1"')
    expect(tomlText).not.toContain('\\\\?\\')

    const uncConfig = {
      mcpServers: {
        'kongjie-canvas': {
          command: 'powershell.exe',
          args: ['-File', '\\\\?\\UNC\\nas\\tools\\canvas-mcp.ps1'],
        },
      },
    }
    expect(JSON.stringify(normalizeCanvasMcpConfig(uncConfig))).toContain(
      '"\\\\\\\\nas\\\\tools\\\\canvas-mcp.ps1"',
    )
    expect(codexMcpConfigText(uncConfig)).toContain(
      'args = ["-File", "\\\\\\\\nas\\\\tools\\\\canvas-mcp.ps1"]',
    )
  })

  it('returns an empty string for a config without a stdio command', () => {
    expect(codexMcpConfigText({ mcpServers: { bad: { url: 'http://127.0.0.1' } } })).toBe('')
    expect(codexMcpConfigText(null)).toBe('')
  })
})
