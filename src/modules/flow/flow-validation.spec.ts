import { validateFlowDefinition } from './flow-validation';

const base = {
  nodes: [
    { id: 'start', type: 'start', data: { anyMessage: true } },
    { id: 'hello', type: 'send_text', data: { text: 'Halo {name}' } },
    { id: 'end', type: 'end', data: {} },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'hello' },
    { id: 'e2', source: 'hello', target: 'end' },
  ],
};

const clone = (value: unknown): never => JSON.parse(JSON.stringify(value)) as never;

describe('validateFlowDefinition', () => {
  it('accepts a minimal valid flow', () => {
    const definition = validateFlowDefinition(clone(base));
    expect(definition.nodes).toHaveLength(3);
  });

  it('rejects duplicate node ids and unknown types', () => {
    const dup = clone(base) as { nodes: unknown[] };
    dup.nodes.push({ id: 'hello', type: 'end', data: {} });
    expect(() => validateFlowDefinition(dup)).toThrow(/duplicated/);

    const unknown = clone(base) as { nodes: Array<{ type: string }> };
    unknown.nodes[1].type = 'teleport';
    expect(() => validateFlowDefinition(unknown)).toThrow(/unknown type/);
  });

  it('requires exactly one start node with a trigger', () => {
    const twoStarts = clone(base) as { nodes: unknown[]; edges: unknown[] };
    twoStarts.nodes.push({ id: 'start2', type: 'start', data: { anyMessage: true } });
    twoStarts.edges.push({ id: 'e3', source: 'start2', target: 'end' });
    expect(() => validateFlowDefinition(twoStarts)).toThrow(/exactly one start/);

    const noTrigger = clone(base) as { nodes: Array<{ data: Record<string, unknown> }> };
    noTrigger.nodes[0].data = {};
    expect(() => validateFlowDefinition(noTrigger)).toThrow(/anyMessage=true or at least one filter/);
  });

  it('rejects edges to unknown nodes and unreachable nodes (naming them)', () => {
    const badEdge = clone(base) as { edges: Array<{ target: string }> };
    badEdge.edges[0].target = 'ghost';
    expect(() => validateFlowDefinition(badEdge)).toThrow(/not a node/);

    const orphan = clone(base) as { nodes: unknown[] };
    orphan.nodes.push({ id: 'orphan', type: 'send_text', data: { text: 'x' } });
    expect(() => validateFlowDefinition(orphan)).toThrow(/unreachable from start: orphan/);
  });

  it('requires both condition branches', () => {
    const definition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'cond', type: 'condition', data: { kind: 'variable', variable: 'jawaban', value: 'ya' } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'cond' },
        { id: 'e2', source: 'cond', target: 'end', sourceHandle: 'true' },
      ],
    };
    expect(() => validateFlowDefinition(definition)).toThrow(/exactly one 'true' and one 'false'/);
  });

  it('validates wait_reply timeout and reply edge', () => {
    const make = (timeoutMinutes: unknown, withEdge = true) => ({
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'wait', type: 'wait_reply', data: { variable: 'nama', timeoutMinutes } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'wait' },
        ...(withEdge ? [{ id: 'e2', source: 'wait', target: 'end' }] : []),
      ],
    });
    expect(() => validateFlowDefinition(make(0))).toThrow(/timeoutMinutes/);
    expect(() => validateFlowDefinition(make(-5))).toThrow(/timeoutMinutes/);
    expect(() => validateFlowDefinition(make(30, false))).toThrow(/exactly one reply/);
    expect(validateFlowDefinition(make(30)).nodes).toHaveLength(3);
  });

  it('validates send_poll option bounds', () => {
    const make = (options: string[]) => ({
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'poll', type: 'send_poll', data: { name: 'Pilih', options } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'poll' },
        { id: 'e2', source: 'poll', target: 'end' },
      ],
    });
    expect(() => validateFlowDefinition(make(['satu']))).toThrow(/2–12/);
    expect(() => validateFlowDefinition(make(Array.from({ length: 13 }, (_, i) => `o${i}`)))).toThrow(/2–12/);
    expect(() => validateFlowDefinition(make(['a', '  ']))).toThrow(/must not be empty/);
    expect(validateFlowDefinition(make(['a', 'b'])).nodes).toHaveLength(3);
  });

  it('validates forward recipients and normalizes phones', () => {
    const make = (recipients: string[]) => ({
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'fwd', type: 'forward', data: { recipients } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'fwd' },
        { id: 'e2', source: 'fwd', target: 'end' },
      ],
    });
    expect(() => validateFlowDefinition(make(Array.from({ length: 21 }, () => '081234567890')))).toThrow(/at most 20/);
    expect(() => validateFlowDefinition(make(['bukan-nomor']))).toThrow(/not a valid phone/);
    const normalized = validateFlowDefinition(make(['081234567890', '+62 812-3456-7890']));
    const fwd = normalized.nodes.find(node => node.id === 'fwd');
    expect((fwd?.data as { recipients: string[] }).recipients).toEqual(['6281234567890']);
  });

  it('rejects reserved variable names and bad delay values', () => {
    const reserved = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'wait', type: 'wait_reply', data: { variable: 'name' } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'wait' },
        { id: 'e2', source: 'wait', target: 'end' },
      ],
    };
    expect(() => validateFlowDefinition(reserved)).toThrow(/reserved/);

    const delay = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'd', type: 'delay', data: { seconds: 0 } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'd' },
        { id: 'e2', source: 'd', target: 'end' },
      ],
    };
    expect(() => validateFlowDefinition(delay)).toThrow(/delay.seconds/);
  });

  it('rejects a non-object definition', () => {
    expect(() => validateFlowDefinition(null)).toThrow(/must be an object/);
    expect(() => validateFlowDefinition({ nodes: 'x', edges: [] })).toThrow(/must be an array/);
  });
});
