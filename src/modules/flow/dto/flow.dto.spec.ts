import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { CreateFlowDto, SimulateFlowDto, UpdateFlowDto } from './flow.dto';
import { CreateKnowledgeEntryDto, UpsertAiConfigDto } from '../../ai/dto/ai.dto';

function errorsFor<T extends object>(cls: new () => T, obj: object): Promise<ValidationError[]> {
  return validate(plainToInstance(cls, obj));
}

const validDefinition = {
  nodes: [
    { id: 'start', type: 'start', data: { anyMessage: true } },
    { id: 'end', type: 'end', data: {} },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
};

/** Blank (whitespace-only) strings are a 400 at the DTO boundary, never stored. */
describe('Fase 4 DTO blank-string validation', () => {
  it('CreateFlowDto rejects blank name/sessionId and accepts a valid payload', async () => {
    const blank = await errorsFor(CreateFlowDto, { sessionId: 'sessA', name: '   ', definition: validDefinition });
    expect(blank.some(e => e.property === 'name')).toBe(true);
    const blankSession = await errorsFor(CreateFlowDto, { sessionId: ' ', name: 'Menu', definition: validDefinition });
    expect(blankSession.some(e => e.property === 'sessionId')).toBe(true);
    expect(
      await errorsFor(CreateFlowDto, { sessionId: 'sessA', name: 'Menu', definition: validDefinition }),
    ).toHaveLength(0);
  });

  it('CreateFlowDto rejects an unknown node type', async () => {
    const errs = await errorsFor(CreateFlowDto, {
      sessionId: 'sessA',
      name: 'Menu',
      definition: { nodes: [{ id: 'x', type: 'teleport', data: {} }], edges: [] },
    });
    expect(errs.some(e => e.property === 'definition')).toBe(true);
  });

  it('UpdateFlowDto rejects a blank name but allows omission', async () => {
    expect((await errorsFor(UpdateFlowDto, { name: '  ' })).some(e => e.property === 'name')).toBe(true);
    expect(await errorsFor(UpdateFlowDto, { enabled: false })).toHaveLength(0);
  });

  it('SimulateFlowDto requires at least one message from user', async () => {
    expect((await errorsFor(SimulateFlowDto, { messages: [] })).some(e => e.property === 'messages')).toBe(true);
    expect(await errorsFor(SimulateFlowDto, { messages: [{ from: 'user', text: 'menu' }] })).toHaveLength(0);
  });

  it('UpsertAiConfigDto rejects blank baseUrl/model/apiKey', async () => {
    expect((await errorsFor(UpsertAiConfigDto, { baseUrl: '  ' })).some(e => e.property === 'baseUrl')).toBe(true);
    expect((await errorsFor(UpsertAiConfigDto, { model: ' ' })).some(e => e.property === 'model')).toBe(true);
    expect((await errorsFor(UpsertAiConfigDto, { apiKey: '   ' })).some(e => e.property === 'apiKey')).toBe(true);
    expect(await errorsFor(UpsertAiConfigDto, { apiKey: null })).toHaveLength(0);
  });

  it('CreateKnowledgeEntryDto rejects blank title/content', async () => {
    expect(
      (await errorsFor(CreateKnowledgeEntryDto, { title: ' ', content: 'isi' })).some(e => e.property === 'title'),
    ).toBe(true);
    expect(
      (await errorsFor(CreateKnowledgeEntryDto, { title: 'T', content: '  \n ' })).some(e => e.property === 'content'),
    ).toBe(true);
    expect(await errorsFor(CreateKnowledgeEntryDto, { title: 'T', content: 'isi' })).toHaveLength(0);
  });
});
