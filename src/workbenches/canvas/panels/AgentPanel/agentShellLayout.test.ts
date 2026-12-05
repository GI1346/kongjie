import { describe, expect, it } from 'vitest'
import { AGENT_SHELL_WIDTH_MIN, AGENT_SHELL_SNAP_THRESHOLD, agentShellAvailableWidth, agentShellMaxWidth, agentShellWidth,
  agentShellSnapWidths, nearestAgentShellSnap, dampAgentShellWidth, resizedAgentShellWidth, parseAgentShellState, parseLegacyAgentShellState } from './agentShellLayout'

describe('固定 Agent 面板宽度', () => {
  it('keeps width bounds, left-edge drag and keyboard increments', () => {
    expect(agentShellWidth(100,1440)).toBe(AGENT_SHELL_WIDTH_MIN)
    expect(agentShellMaxWidth(1920)).toBe(720)
    expect(agentShellWidth(5000,1920)).toBe(720)
    expect(resizedAgentShellWidth(420,800,700,1440)).toBe(520)
    expect(agentShellWidth(420+16,1440)).toBe(436)
  })
  it('uses available width for soft snap levels', () => {
    const available=agentShellAvailableWidth(1440,64)
    expect(available).toBe(1361)
    expect(agentShellSnapWidths(available)).toEqual([360,432,576])
    expect(nearestAgentShellSnap(570,available)).toBe(576)
    expect(dampAgentShellWidth(570,available)).toBeGreaterThan(570)
    expect(dampAgentShellWidth(576+AGENT_SHELL_SNAP_THRESHOLD*2,available)).toBe(648)
  })
  it('migrates the panel width without retaining any floating coordinates', () => {
    expect(parseAgentShellState(JSON.stringify({orb:{x:640,y:420},width:480}))).toEqual({width:480})
    expect(parseLegacyAgentShellState(JSON.stringify({orb:{x:2,y:3},panel:{width:500}}))).toEqual({width:500})
    expect(parseAgentShellState('{}')).toBeNull()
    expect(parseAgentShellState('bad')).toBeNull()
  })
})
