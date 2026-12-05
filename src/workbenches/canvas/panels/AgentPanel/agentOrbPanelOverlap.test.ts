import { expect, it } from 'vitest'
const source = (import.meta.glob('./AgentDock.tsx', { eager: true, query: '?raw', import: 'default' }) as Record<string,string>)['./AgentDock.tsx']!
it('fixed handles only exist for the active host; shell keeps the running session mounted on collapse', () => {
  expect(source).not.toContain('data-agent-orb')
  expect(source).not.toContain('onOrbPointerDown')
  expect(source).toContain('active && !open && handleTarget')
  expect(source).toContain('aria-expanded={open}')
  expect(source).toContain('mounted && portalTarget && shell')
  expect(source).toContain('hidden={!active || panelHidden}')
})
