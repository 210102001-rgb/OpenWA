import { isSendableChatId } from './chat-id.util';

describe('isSendableChatId', () => {
  it.each([
    ['phone @c.us', '628123456789@c.us'],
    ['raw protocol @s.whatsapp.net', '628123456789@s.whatsapp.net'],
    ['group @g.us', '120363000000000000@g.us'],
    ['legacy group with hyphen', '628123456789-1234567890@g.us'],
    ['privacy id @lid', '148004841455867@lid'],
    ['channel @newsletter', '120363000000000000@newsletter'],
    ['multi-device suffix', '628123456789:12@c.us'],
  ])('accepts %s', (_label, chatId) => {
    expect(isSendableChatId(chatId)).toBe(true);
  });

  it.each([
    ['non-numeric phone (the audit case)', 'abc@c.us'],
    ['bare number, no domain', '628123456789'],
    ['empty string', ''],
    ['empty local part', '@c.us'],
    ['unknown domain', '628123456789@example.com'],
    ['status pseudo-JID', 'status@broadcast'],
    ['broadcast list', '123456789@broadcast'],
    ['surrounding whitespace', ' 628123456789@c.us '],
    ['garbage', 'not-a-wid!!'],
    ['non-numeric group', 'abc@g.us'],
    ['non-numeric device suffix', '628123456789:phone@c.us'],
  ])('rejects %s', (_label, chatId) => {
    expect(isSendableChatId(chatId)).toBe(false);
  });

  it('rejects non-strings', () => {
    expect(isSendableChatId(undefined)).toBe(false);
    expect(isSendableChatId(null)).toBe(false);
    expect(isSendableChatId(628123456789)).toBe(false);
  });
});
