import { describe, expect, it, vi } from 'vitest'
import type { GraphSnapshot } from '../../../domain/canvas/model/graph'
import type { NodeSnapshot } from '../../../domain/canvas/model/node'
import type { NodeDerivedMaps } from '../useNodeDerivedMaps'
import type { FlowNodeData } from './FlowNode'
import {
  derivedPropsFor,
  flowEdgesFor,
  flowMeasurementKey,
  flowNodesFor,
  flowRunPresentationOf,
} from './flowSurfaceRenderModel'

function node(
  id: string,
  options: Partial<NodeSnapshot> & Pick<NodeSnapshot, 'type' | 'x' | 'y'>,
): NodeSnapshot {
  return {
    id,
    projectId: 'project',
    parentId: null,
    w: 100,
    h: 80,
    title: id,
    disabled: false,
    ...options,
  } as NodeSnapshot
}

function graph(nodes: NodeSnapshot[], edges: GraphSnapshot['edges'] = []): GraphSnapshot {
  return { projectId: 'project', nodes, edges }
}

function derived(): NodeDerivedMaps {
  return {
    upstreamHashes: new Map([['n1', ['hash']]]),
    upstreamPromptCounts: new Map([['n1', 2]]),
    runnableDownstream: new Map([['n1', true]]),
    upstreamImageInputs: new Map(),
    inputPortAssets: new Map(),
    excluded: new Set(),
  }
}

describe('FlowSurface render model', () => {
  it('projects node run state without changing canceled semantics', () => {
    expect(flowRunPresentationOf(undefined)).toEqual({
      running: false,
      queued: false,
      stopped: false,
      error: null,
      runMode: 'idle',
    })
    expect(flowRunPresentationOf({ kind: 'queued' } as never)).toMatchObject({
      running: true,
      queued: true,
      stopped: false,
      error: null,
      runMode: 'single',
    })
    expect(flowRunPresentationOf({ kind: 'running' } as never)).toMatchObject({
      running: true,
      queued: false,
      stopped: false,
      error: null,
      runMode: 'single',
    })
    expect(flowRunPresentationOf({ kind: 'canceled' } as never)).toMatchObject({
      running: false,
      queued: false,
      stopped: true,
      runMode: 'single',
    })
  })

  it('maps graph-level derived values by node id', () => {
    expect(derivedPropsFor(derived(), 'n1')).toEqual({
      upstreamAssetHashes: ['hash'],
      upstreamPromptCount: 2,
      hasRunnableDownstream: true,
      upstreamImageInputs: undefined,
      inputPortAssets: undefined,
      excluded: false,
      upstreamPickDimmed: false,
    })
  })

  it('projects top-level nodes and attaches container children only at container roots', () => {
    const child = node('child', { type: 'prompt', x: 0, y: 0, parentId: 'group' })
    const group = node('group', { type: 'group', x: 20, y: 30 })
    const top = node('top', { type: 'prompt', x: 200, y: 100 })
    const renderChild = vi.fn()
    const nodes = flowNodesFor({
      graph: graph([group, child, top]),
      selection: ['top'],
      derived: derived(),
      childIndex: new Map([['group', [child]]]),
      nodeStateOf: () => undefined,
      emitFor: () => vi.fn(),
      resize: vi.fn(),
      renderChild,
    })
    expect(nodes.map((entry) => entry.id)).toEqual(['group', 'top'])
    expect(nodes[0].data.childNodes).toEqual([child])
    expect(nodes[0].data.renderChild).toBe(renderChild)
    expect(nodes[1].selected).toBe(true)
  })

  it('dims nodes outside the current node and its direct upstream set', () => {
    const nodes = flowNodesFor({
      graph: graph(
        [
          node('current', { type: 'prompt', x: 0, y: 0 }),
          node('upstream', { type: 'prompt', x: 200, y: 0 }),
          node('other', { type: 'prompt', x: 400, y: 0 }),
        ],
        [{ id: 'edge', source: 'upstream', target: 'current' }] as GraphSnapshot['edges'],
      ),
      selection: ['current'],
      derived: derived(),
      childIndex: new Map(),
      nodeStateOf: () => undefined,
      emitFor: () => vi.fn(),
      resize: vi.fn(),
      upstreamPick: { nodeId: 'current', allowedIds: new Set(['current', 'upstream']) },
    })
    expect(nodes.map((entry) => [entry.id, entry.data.upstreamPickDimmed])).toEqual([
      ['current', false],
      ['upstream', false],
      ['other', true],
    ])
  })

  it('filters child edges out of the RF edge list', () => {
    const parent = node('parent', { type: 'group', x: 0, y: 0 })
    const child = node('child', { type: 'prompt', x: 0, y: 0, parentId: 'parent' })
    const top = node('top', { type: 'prompt', x: 200, y: 0 })
    const snapshot = graph(
      [parent, child, top],
      [
        { id: 'child-edge', source: 'child', target: 'top' },
        { id: 'top-edge', source: 'top', target: 'parent' },
      ] as GraphSnapshot['edges'],
    )
    const edges = flowEdgesFor({
      edges: snapshot.edges,
      childEdgeIds: new Set(['child-edge']),
      selection: ['top'],
      edgeSelection: ['top-edge'],
      removeEdge: vi.fn(),
    })
    expect(edges.map((edge) => edge.id)).toEqual(['top-edge'])
    expect(edges[0].selected).toBe(true)
    expect(edges[0].data?.related).toBe(true)
  })

  it('reuses unchanged node and edge projections while another node moves', () => {
    const stable = node('stable', { type: 'generation', x: 0, y: 0 })
    const moving = node('moving', { type: 'generation', x: 200, y: 0 })
    const emits = new Map<string, FlowNodeData['emit']>()
    const emitFor = (id: string) => {
      const existing = emits.get(id)
      if (existing) return existing
      const emit: FlowNodeData['emit'] = () => {}
      emits.set(id, emit)
      return emit
    }
    const baseInput = {
      selection: ['moving'],
      derived: derived(),
      childIndex: new Map<string, NodeSnapshot[]>(),
      nodeStateOf: () => undefined,
      emitFor,
      resize: vi.fn(),
    }
    const first = flowNodesFor({
      ...baseInput,
      graph: graph([stable, moving]),
    })
    const moved = { ...moving, x: 260 }
    const second = flowNodesFor(
      {
        ...baseInput,
        graph: graph([stable, moved]),
      },
      first,
    )
    expect(second[0]).toBe(first[0])
    expect(second[1]).not.toBe(first[1])
    expect(second[1].data.node).toBe(moved)

    const duringDrag = flowNodesFor(
      {
        ...baseInput,
        graph: graph([stable, moved]),
        optimisticDrag: true,
      },
      first,
    )
    expect(duringDrag[1]).not.toBe(first[1])
    expect(duringDrag[1].position).toEqual({ x: 260, y: 0 })
    expect(duringDrag[1].data).toBe(first[1].data)

    const removeEdge = vi.fn()
    const edges = [{ id: 'edge', source: 'stable', target: 'moving' }] as GraphSnapshot['edges']
    const firstEdges = flowEdgesFor({
      edges,
      childEdgeIds: new Set(),
      selection: ['moving'],
      edgeSelection: [],
      removeEdge,
    })
    const secondEdges = flowEdgesFor(
      {
        edges,
        childEdgeIds: new Set(),
        selection: ['moving'],
        edgeSelection: [],
        removeEdge,
      },
      firstEdges,
    )
    expect(secondEdges[0]).toBe(firstEdges[0])
  })

  it('measurement key changes when endpoints or ports change', () => {
    const base = graph(
      [node('a', { type: 'prompt', x: 0, y: 0 }), node('b', { type: 'prompt', x: 200, y: 0 })],
      [{ id: 'e', source: 'a', target: 'b', sourcePort: 'out', targetPort: 'in' }] as GraphSnapshot['edges'],
    )
    expect(flowMeasurementKey(base)).toContain('e:a>b:out>in')
    expect(
      flowMeasurementKey({
        ...base,
        edges: [{ ...base.edges[0], source: 'b', target: 'a' }],
      }),
    ).not.toBe(flowMeasurementKey(base))
  })
})
