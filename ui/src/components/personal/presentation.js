// Slide content is plain text. The same bounded slide model is used for review
// and export. No model-supplied HTML, URLs or executable options are rendered.
export function parseSlides(value) {
  const raw = String(value || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const invalid = new Error('The draft is not a supported slide deck. Request changes before accepting it.');
  let deck;
  try {
    deck = JSON.parse(raw);
  } catch {
    throw invalid;
  }
  const text = (s, max) => {
    if (typeof s !== 'string' || !s.trim() || s.length > max || /[\x00-\x08\x0b-\x1f]/.test(s)) throw invalid;
    return s.trim();
  };
  if (!Array.isArray(deck?.slides) || deck.slides.length < 3 || deck.slides.length > 8) throw invalid;
  return {
    title: text(deck.title, 80),
    slides: deck.slides.map((slide) => {
      if (!Array.isArray(slide?.points) || slide.points.length < 2 || slide.points.length > 3) throw invalid;
      return {title: text(slide.title, 82), points: slide.points.map((s) => text(s, 145))};
    }),
  };
}

export async function downloadSlides(deck) {
  const {default: PowerPoint} = await import('pptxgenjs');
  const file = new PowerPoint();
  file.layout = 'LAYOUT_WIDE';
  file.title = deck.title;
  file.author = 'Agently';
  deck.slides.forEach(({title, points}, i) => {
    const slide = file.addSlide();
    slide.background = {color: 'F6F8FC'};
    const add = (s, x, y, w, h, fontSize, options = {}) =>
      slide.addText(s, {
        x,
        y,
        w,
        h,
        fontSize,
        margin: 0,
        fontFace: 'Aptos',
        color: '192E46',
        fit: 'shrink',
        valign: 'middle',
        ...options,
      });
    const blue = '2358B9';
    add(deck.title, 0.78, 0.45, 10.8, 0.38, 14, {bold: true, color: blue});
    add(i + 1 + ' / ' + deck.slides.length, 11.63, 0.45, 0.9, 0.38, 13, {align: 'right', color: blue});
    add(title, 0.75, 1.06, 11.8, 1.42, 34, {bold: true});
    slide.addShape(file.ShapeType.line, {
      x: 0.78,
      y: 2.72,
      w: 11.72,
      h: 0,
      line: {color: 'CBD5E6', width: 1.4},
    });
    points.forEach((point, j) => {
      const y = 3.04 + j * 1.28;
      add('0' + (j + 1), 0.78, y, 0.7, 1, 16, {bold: true, color: blue});
      add(point, 1.63, y, 10.86, 1, 20);
    });
  });
  const name = deck.title.replace(/[^\p{L}\p{N} -]/gu, '').trim() || 'Presentation';
  await file.writeFile({fileName: name + '.pptx', compression: true});
}
