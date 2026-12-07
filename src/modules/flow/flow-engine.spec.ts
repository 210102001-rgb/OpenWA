import { FlowPort, FlowRunState, runFlow } from './flow-engine';
import { FlowDefinition } from './flow-types';

function makePort(overrides: Partial<FlowPort> = {}): { port: FlowPort; texts: string[]; polls: string[] } {
  const texts: string[] = [];
  const polls: string[] = [];
  const port: FlowPort = {
    sendText: text => {
      texts.push(text);
      return Promise.resolve(true);
    },
    sendPoll: (name, options) => {
      polls.push(`${name}:${options.join(',')}`);
      return Promise.resolve(true);
    },
    forward: () => Promise.resolve(),
    aiReply: () => Promise.resolve('jawaban AI'),
    startSubmission: () => Promise.resolve(true),
    ...overrides,
  };
  return { port, texts, polls };
}

function state(overrides: Partial<FlowRunState> = {}): FlowRunState {
  return {
    variables: {},
    lastMessage: 'halo',
    message: { body: 'halo', from: '628111@c.us', chatId: '628111@c.us', isGroup: false, type: 'text', fromMe: false },
    lastPollChoice: null,
    senderName: 'Budi',
    senderPhone: '628111',
    chatId: '628111@c.us',
    ...overrides,
  };
}

describe('flow engine', () => {
  it('substitutes {name}, {sender}, and flow variables in send_text', async () => {
    const definition: FlowDefinition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'set', type: 'set_variable', data: { variable: 'kota', value: 'Surakarta' } },
        { id: 'send', type: 'send_text', data: { text: 'Halo {name} ({sender}) dari {kota}' } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'set' },
        { id: 'e2', source: 'set', target: 'send' },
        { id: 'e3', source: 'send', target: 'end' },
      ],
    };
    const { port, texts } = makePort();
    const outcome = await runFlow(definition, 'start', state(), port);
    expect(outcome.status).toBe('completed');
    expect(texts).toEqual(['Halo Budi (628111) dari Surakarta']);
    expect(outcome.variables.kota).toBe('Surakarta');
  });

  it('branches on a variable condition (true and false)', async () => {
    const definition: FlowDefinition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        {
          id: 'cond',
          type: 'condition',
          data: { kind: 'variable', variable: 'jawaban', operator: 'equals', value: 'ya' },
        },
        { id: 'yes', type: 'send_text', data: { text: 'Siap!' } },
        { id: 'no', type: 'send_text', data: { text: 'Baik, lain kali.' } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'cond' },
        { id: 'e2', source: 'cond', target: 'yes', sourceHandle: 'true' },
        { id: 'e3', source: 'cond', target: 'no', sourceHandle: 'false' },
        { id: 'e4', source: 'yes', target: 'end' },
        { id: 'e5', source: 'no', target: 'end' },
      ],
    };
    const yes = makePort();
    await runFlow(definition, 'start', state({ variables: { jawaban: 'YA' } }), yes.port);
    expect(yes.texts).toEqual(['Siap!']);

    const no = makePort();
    await runFlow(definition, 'start', state({ variables: { jawaban: 'tidak' } }), no.port);
    expect(no.texts).toEqual(['Baik, lain kali.']);
  });

  it('branches on a keyword condition through the filter engine', async () => {
    const definition: FlowDefinition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        {
          id: 'cond',
          type: 'condition',
          data: {
            kind: 'keyword',
            filters: { conditions: [{ field: 'body', operator: 'contains', value: ['harga', 'price'] }] },
          },
        },
        { id: 'yes', type: 'send_text', data: { text: 'Harga: Rp50rb' } },
        { id: 'no', type: 'send_text', data: { text: 'Ada yang bisa dibantu?' } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'cond' },
        { id: 'e2', source: 'cond', target: 'yes', sourceHandle: 'true' },
        { id: 'e3', source: 'cond', target: 'no', sourceHandle: 'false' },
        { id: 'e4', source: 'yes', target: 'end' },
        { id: 'e5', source: 'no', target: 'end' },
      ],
    };
    const hit = makePort();
    await runFlow(
      definition,
      'start',
      state({ lastMessage: 'berapa price-nya?', message: { body: 'berapa price-nya?', from: '628111@c.us' } }),
      hit.port,
    );
    expect(hit.texts).toEqual(['Harga: Rp50rb']);
  });

  it('branches on the last poll choice', async () => {
    const definition: FlowDefinition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'poll', type: 'send_poll', data: { name: 'Pilih {name}', options: ['Pagi', 'Siang'] } },
        { id: 'cond', type: 'condition', data: { kind: 'poll_choice', operator: 'equals', value: 'Pagi' } },
        { id: 'yes', type: 'send_text', data: { text: 'Pagi dipilih' } },
        { id: 'no', type: 'send_text', data: { text: 'Siang dipilih' } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'poll' },
        { id: 'e2', source: 'poll', target: 'cond' },
        { id: 'e3', source: 'cond', target: 'yes', sourceHandle: 'true' },
        { id: 'e4', source: 'cond', target: 'no', sourceHandle: 'false' },
        { id: 'e5', source: 'yes', target: 'end' },
        { id: 'e6', source: 'no', target: 'end' },
      ],
    };
    const { port, texts, polls } = makePort();
    await runFlow(definition, 'start', state({ lastPollChoice: 'pagi' }), port);
    expect(polls).toEqual(['Pilih Budi:Pagi,Siang']);
    expect(texts).toEqual(['Pagi dipilih']);
  });

  it('parks on wait_reply with its timeout', async () => {
    const definition: FlowDefinition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'ask', type: 'send_text', data: { text: 'Nama Anda?' } },
        { id: 'wait', type: 'wait_reply', data: { variable: 'nama', timeoutMinutes: 15 } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'ask' },
        { id: 'e2', source: 'ask', target: 'wait' },
        { id: 'e3', source: 'wait', target: 'end' },
      ],
    };
    const { port, texts } = makePort();
    const outcome = await runFlow(definition, 'start', state(), port);
    expect(outcome.status).toBe('waiting');
    if (outcome.status === 'waiting') {
      expect(outcome.waitNodeId).toBe('wait');
      expect(outcome.timeoutMinutes).toBe(15);
    }
    expect(texts).toEqual(['Nama Anda?']);
  });

  it('parks on delay with the resume node', async () => {
    const definition: FlowDefinition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'd', type: 'delay', data: { seconds: 30 } },
        { id: 'send', type: 'send_text', data: { text: 'lanjut' } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'd' },
        { id: 'e2', source: 'd', target: 'send' },
        { id: 'e3', source: 'send', target: 'end' },
      ],
    };
    const { port, texts } = makePort();
    const outcome = await runFlow(definition, 'start', state(), port);
    expect(outcome.status).toBe('delayed');
    if (outcome.status === 'delayed') {
      expect(outcome.resumeNodeId).toBe('send');
      expect(outcome.delaySeconds).toBe(30);
    }
    expect(texts).toEqual([]);
  });

  it('stops a graph loop at the step guard', async () => {
    const definition: FlowDefinition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'a', type: 'set_variable', data: { variable: 'x', value: '1' } },
        { id: 'b', type: 'set_variable', data: { variable: 'x', value: '2' } },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'a' },
        { id: 'e2', source: 'a', target: 'b' },
        { id: 'e3', source: 'b', target: 'a' },
      ],
    };
    const { port } = makePort();
    const outcome = await runFlow(definition, 'start', state(), port, { maxSteps: 10 });
    expect(outcome.status).toBe('loop_guard');
    expect(outcome.steps[outcome.steps.length - 1].action).toBe('loop_guard');
  });

  it('ai_reply stores its output variable and sends the answer', async () => {
    const definition: FlowDefinition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'ai', type: 'ai_reply', data: { outputVariable: 'jawaban_ai' } },
        { id: 'echo', type: 'send_text', data: { text: 'AI bilang: {jawaban_ai}' } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'ai' },
        { id: 'e2', source: 'ai', target: 'echo' },
        { id: 'e3', source: 'echo', target: 'end' },
      ],
    };
    const { port, texts } = makePort();
    const outcome = await runFlow(definition, 'start', state(), port);
    expect(outcome.variables.jawaban_ai).toBe('jawaban AI');
    expect(texts).toEqual(['jawaban AI', 'AI bilang: jawaban AI']);
  });

  it('start_submission ends the run with the submission outcome', async () => {
    const definition: FlowDefinition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'sub', type: 'start_submission', data: { formId: 'form-1' } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'sub' },
        { id: 'e2', source: 'sub', target: 'end' },
      ],
    };
    const ok = makePort();
    expect((await runFlow(definition, 'start', state(), ok.port)).status).toBe('submission');
    const missing = makePort({ startSubmission: () => Promise.resolve(false) });
    expect((await runFlow(definition, 'start', state(), missing.port)).status).toBe('completed');
  });

  it('reports send_failed at the node whose send was refused', async () => {
    const definition: FlowDefinition = {
      nodes: [
        { id: 'start', type: 'start', data: { anyMessage: true } },
        { id: 'send', type: 'send_text', data: { text: 'halo' } },
        { id: 'end', type: 'end', data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'send' },
        { id: 'e2', source: 'send', target: 'end' },
      ],
    };
    const { port } = makePort({ sendText: () => Promise.resolve(false) });
    const outcome = await runFlow(definition, 'start', state(), port);
    expect(outcome.status).toBe('send_failed');
    if (outcome.status === 'send_failed') expect(outcome.nodeId).toBe('send');
  });
});
