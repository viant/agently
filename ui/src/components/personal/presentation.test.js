import {describe, expect, it} from 'vitest';
import {parseSlides} from './presentation';

describe('Reviewable slide content', () => {
  const deck = {
    title: 'Project update',
    slides: ['Baseline', 'Result', 'Next step'].map((title) => ({
      title,
      points: ['One finding', 'One decision'],
    })),
  };
  it('shares plain text between the preview and export and drops arbitrary renderer options', () => {
    const raw = {
      ...deck,
      slides: deck.slides.map((s) => ({...s, hyperlink: {url: 'https://example.test/'}})),
    };
    expect(parseSlides(JSON.stringify(raw))).toEqual(deck);
    expect(parseSlides(['```json', JSON.stringify(deck), '```'].join(String.fromCharCode(10)))).toEqual(deck);
  });
  it.each([
    '',
    'null',
    '{"title":"draft"}',
    JSON.stringify({...deck, slides: [deck.slides[0]]}),
    JSON.stringify({...deck, title: 'x'.repeat(81)}),
    JSON.stringify({...deck, slides: deck.slides.map((s) => ({...s, points: []}))}),
  ])('rejects incomplete or unrenderable documents', (raw) =>
    expect(() => parseSlides(raw)).toThrow('Request changes')
  );
});
