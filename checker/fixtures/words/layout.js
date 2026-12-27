/**
 * Where every word stands, worked out without a graphics card. Copy this file into an instrument of your own and leave it as it is, so that
 * a newer one can take its place. Margins, letter sizes and times are settings: `arrange(lines, { ..., settings: { foot: -0.62, lead: 0.44 } })`.
 *
 * Heights go from -1 to 1 up the picture, and widths by the same measure. Words are measured in rows: a word of width 3 is
 * three times as wide as its row is high. `arrange` does the work, once for each shape of picture. `standing` reads one moment from it.
 *
 * - A line too long to read at a glance becomes pages, which follow each other at the times of their words.
 * - A page breaks into rows, and those stay together as one block, in reading order.
 * - Every block has a place of its own for as long as any of it shows, also beside another line of its lane. It never moves.
 */

/** What `settings` may hold, and what counts for all that it leaves out. */
export const DEFAULTS = Object.freeze({
  /** Words keep inside this: from `foot`, here just above the floor, up to `top`, and as far to the sides as `side` of the picture's half width. */
  foot: 0.02, top: 0.9, side: 0.9,
  /** Rows of the lead and of the other voices at letter size 1, and the largest letter size there is. */
  lead: 0.36, voice: 0.2, largest: 1.4,
  /** The space between two words and the widest row that is still read at a glance, both in rows, and how many rows a page may have: at least 2. */
  gap: 0.3, glance: 14, most_rows: 3,
  /** Seconds in which a page comes and goes. */
  come: 0.12, leave: 0.35,
  /**
   * Two lines of one lane that overlap by no more than `touch` seconds only touch and are no duet: the earlier one makes room when the next
   * begins, if its last word began at least `read` seconds before. Both limits come from the word times of only three songs, whose lead
   * lines ran into each other by 0.01 to 0.12 s. Yours may need others. `read` stays above `touch` by more than `SLACK`, so that every
   * word is still seen up to its middle.
   */
  touch: 0.15, read: 0.25,
  /** At such a handover the one leaves and the next comes this fast, so that the picture isn't left without words in the middle of the singing. */
  quick: 0.05,
});
/** A page may go this long before the next one starts, and may lose this much of its last word when the word times run into each other a little. */
const HANDOVER = 0.04, SLACK = 0.05, LIT = 0.06;
/** How many blocks of two rows always have room at once, one for each lane. So the lowest row there is, `least`, is a tenth of the way from `foot` to `top`. */
const BLOCKS = 5;
/** No setting is larger than this: sizes near the end of the numbers would never shrink to fit. */
const MOST = 100;

/** All settings, checked. What cannot work is an error and not a silent default, or a slip of the pen would look like a fault of the layout. */
function settled(own = {}) {
  const wrong = (why) => { throw new Error(`layout settings: ${why}`); };
  if (own === null || typeof own !== "object" || Array.isArray(own)) wrong("they must be an object, such as { foot: -0.62 }");
  const all = { ...DEFAULTS, ...own };
  for (const [name, value] of Object.entries(all)) {
    if (!Object.hasOwn(DEFAULTS, name)) wrong(`there is no "${name}", only ${Object.keys(DEFAULTS).join(", ")}`);
    if (!Number.isFinite(value)) wrong(`${name} must be a number`);
    if (value > MOST) wrong(`${name} must be at most ${MOST}`);
  }
  const { foot, top, side, lead, largest, most_rows, touch, read } = all;
  if (!(foot >= -1 && top <= 1 && top - foot >= 0.1 - 1e-9)) wrong("foot must be at least 0.1 below top, and both from -1 to 1");
  if (!(side >= 0.05 && side <= 1)) wrong("side must be from 0.05 to 1");
  if (!(all.glance >= 1)) wrong("glance must be at least 1");
  for (const name of ["lead", "voice", "largest"]) if (!(all[name] > 0)) wrong(`${name} must be above 0`);
  for (const name of ["gap", "come", "leave", "touch", "quick"]) if (!(all[name] >= 0)) wrong(`${name} must not be below 0`);
  if (!(Number.isInteger(most_rows) && most_rows >= 2)) wrong("most_rows must be a whole number of at least 2");
  if (!(read > touch + SLACK)) wrong(`read must be more than ${SLACK} above touch`);
  const least = (top - foot) / (2 * BLOCKS);
  if (!(lead * largest > least)) wrong(`lead times largest must be above ${least.toFixed(3)}, the lowest row between this foot and top`);
  return { settings: Object.freeze(all), least };
}

const ramp = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const wanted = (lane, size, { lead, voice }) => (lane ? voice : lead) * size;
const RIGHT_TO_LEFT = /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

/**
 * Marks the words that run against the direction of their line, such as an English name in a Hebrew one. A number runs like the word
 * before it. A word of signs alone does so only if the next word with letters or digits agrees, and else runs like the line.
 */
function directed(words, turned) {
  let last = turned;
  const own = words.map(({ text }) => (/\p{L}/u.test(text) ? (last = RIGHT_TO_LEFT.test(text)) : /\p{N}/u.test(text) ? last : null));
  let before = turned;
  return words.map((w, i) => {
    const after = own.slice(i).find((d) => d !== null) ?? turned, way = own[i] ?? (before === after ? after : turned);
    if (own[i] !== null) before = own[i];
    return { ...w, against: way !== turned };
  });
}

/** How far each word of a row is from where its line starts to read. Words that run against the line keep their own order among themselves. */
function along(row, gap) {
  const places = [];
  let x = 0;
  for (let i = 0; i < row.length;) {
    let next = i + 1;
    while (next < row.length && row[next].against === row[i].against) next++;
    const run = row.slice(i, next), wide = widthOf(run, gap);
    if (i && !row[i].glued) x += gap;
    let at = 0;
    run.forEach((w, k) => {
      if (k && !w.glued) at += gap;
      places.push(x + (w.against ? wide - at - w.width : at));
      at += w.width;
    });
    x += wide;
    i = next;
  }
  return places;
}

const widthOf = (row, gap) => row.reduce((sum, w, i) => sum + w.width + (i && !w.glued ? gap : 0), 0);

/** Fills one row after the other. Only a word that is too wide by itself makes a row wider than `limit`. */
function fill(words, limit, gap) {
  const rows = [];
  let wide = Infinity;
  for (const w of words) {
    const more = w.width + (w.glued ? 0 : gap);
    if (wide + more <= limit + 1e-9) { rows.at(-1).push(w); wide += more; } else { rows.push([w]); wide = w.width; }
  }
  return rows;
}

/** As few rows as `fill` needs, or as few pairs of rows, but evenly filled, so that no last word is left alone. */
function even(words, limit, gap, together = 1) {
  const count = (most) => Math.ceil(fill(words, most, gap).length / together), least = count(limit);
  let low = 0, high = limit;
  for (let i = 0; i < 14; i++) { const middle = (low + high) / 2; if (count(middle) === least) high = middle; else low = middle; }
  return fill(words, high, gap);
}

/** A word wider than a row, such as a whole line of Japanese, comes in short pieces, lit one after the other, that fill rows of any width. */
function pieces({ text, start, end, shared }, limit, { measure, split }) {
  const width = measure(text), parts = width > limit ? split(text) : [text];
  if (parts.length < 2) return [{ text, start, end, width, shared }];
  const cut = [], at = (i) => start + ((end - start) * i) / parts.length;
  for (const [i, part] of parts.entries()) {
    const last = cut.at(-1), width = last && measure(last.text + part);
    if (last && width <= limit / 4) Object.assign(last, { text: last.text + part, end: at(i + 1), width });
    else cut.push({ text: part, start: at(i), end: at(i + 1), width: measure(part), glued: i > 0, shared });
  }
  return cut;
}

/**
 * Marks the words that share the time of one label, such as those of a phrase that nobody timed word by word: `shared` is the same object.
 * Two labels never do, also where they have the same time.
 */
function together({ printed, words }) {
  const labels = words.flatMap((w, i) => w.text.split(" ").map(() => i));
  let shared;
  return printed.map(({ text, start, end }, i) => {
    // Labels that say something else than the text gave no word its time, and then no two have the same.
    if (labels[i] === labels[i - 1] && shared?.start === start && shared.end === end) shared.words++; else shared = { start, end, words: 1 };
    return { text, start, end, shared };
  });
}

/**
 * Words that share one time and fill several pages would all show at once, the later pages above the earlier ones. So those pages share the time
 * out by the width of their words, and the words of each light up with it. On one page they keep it. A time too short for that is left as it is.
 * `count` adds up the labels of both kinds: `turned` and `at_once`.
 */
function takeTurns(pages, count) {
  const parts = Map.groupBy(pages.flatMap((words, page) => words.map((word) => ({ word, page }))), ({ word }) => word.shared);
  for (const [{ start, end, words }, all] of parts) {
    const turns = [...Map.groupBy(all, ({ page }) => page).values()], wide = (list) => list.reduce((sum, { word }) => sum + word.width, 0);
    if (words < 2 || turns.length < 2) continue;
    if (Math.min(...turns.map((turn) => ((end - start) * wide(turn)) / wide(all))) < 2 * LIT) { count.at_once++; continue; }
    count.turned++;
    let at = start;
    for (const turn of turns) {
      const until = at + ((end - start) * wide(turn)) / wide(all);
      for (const { word } of turn) Object.assign(word, { start: at, end: until });
      at = until;
    }
  }
  return pages;
}

/**
 * The pages of one line, each with the time it is sung. A page ends when the next one starts, or with its line. While a word of it
 * is still sung then, it stays until that word is over, and so gets a place beside the next one. Where there is no room for that,
 * `soon` is how it may go: with the next one all the same, once its last word has been seen to light up.
 */
function pagesOf(line, index, limit, letters, gap, count) {
  const turned = RIGHT_TO_LEFT.test(line.text), words = directed(together(line).flatMap((w) => pieces(w, limit, letters)), turned);
  const rows = even(words, limit, gap, 2), pages = [];
  for (let i = 0; i < rows.length; i += 2) pages.push(rows.slice(i, i + 2).flat());
  takeTurns(pages, count);
  const latest = (words, time) => words.reduce((most, w) => Math.max(most, time(w)), -Infinity);
  const starts = pages.map((words, i) => -latest([...words, ...(i ? [] : [line])], (w) => -w.start));
  return pages.map((words, i) => {
    const due = latest(words, (w) => (w.start + w.end) / 2), over = latest(words, (w) => w.end), cut = starts[i + 1] ?? line.end;
    const lit = latest(words, (w) => Math.min(w.start + LIT, (w.start + w.end) / 2)), soon = cut >= lit + 0.01 ? { due: lit, end: cut } : { due, end: over };
    return { line: index, lane: line.lane, words, turned, start: starts[i], due, end: cut >= Math.max(due + 0.01, over - SLACK) ? cut : over, soon };
  });
}

/**
 * Ends a line when the next line of its lane begins, if that one only touches it: every page of it that would still show then. It gives new
 * pages, with the lines that take over in `handed`, and leaves the times of the words alone. It runs once, before any page is placed: `soon`
 * gets the same limit, so a page that gives way sooner never stays longer again. A next line that is not sung for longer than this one is an
 * interjection, and stands beside it. The song's own times (`song`) tell: a page can last longer than its line, for a short last word.
 */
function handOver(pages, song, { touch, read }) {
  const latest = (list, time) => list.reduce((most, x) => Math.max(most, time(x)), -Infinity), lines = new Map();
  for (const [line, all] of Map.groupBy(pages, (p) => p.line)) lines.set(line, { line, lane: all[0].lane, start: all[0].start, end: latest(all, (p) => p.end), sung: latest(all.flatMap((p) => p.words), (w) => w.start) });
  for (const a of lines.values()) {
    // Times in seconds are not exact, so a limit that is just met counts as met.
    const least = Math.max(a.sung + read, a.end - touch) - 1e-6;
    const next = [...lines.values()].filter((b) => b !== a && b.lane === a.lane && b.start >= least && b.start < a.end && b.end >= a.end && song[b.line].end > song[a.line].end + 1e-6);
    a.begins = -latest(next, (b) => -b.start);
    a.handed = next.filter((b) => b.start === a.begins).map((b) => b.line);
  }
  return pages.map((page) => {
    const { begins, handed } = lines.get(page.line);
    return page.end > begins ? { ...page, end: begins, soon: { ...page.soon, end: Math.min(page.soon.end, begins) }, handed } : page;
  });
}

/** When each page shows. It makes room for the next one of its lane, unless both are sung at the same time. Its last word is always seen first. */
function show(pages, { come, leave, quick }) {
  for (const lane of Map.groupBy(pages, (p) => p.lane).values()) {
    lane.sort((a, b) => a.start - b.start);
    for (const page of lane) Object.assign(page, { from: page.start - come, coming: come });
    const after = (page, i) => {
      const next = [];
      for (let k = i + 1; k < lane.length && lane[k].start < page.end + leave + come; k++) if (lane[k].start >= page.end) next.push(lane[k]);
      return next;
    };
    lane.forEach((page, i) => {
      for (const next of after(page, i)) {
        next.from = Math.max(next.from, page.end - Math.min(HANDOVER, (page.end - page.due) / 2));
        if (page.handed?.includes(next.line) && next.start === page.end) next.coming = quick;
      }
    });
    lane.forEach((page, i) => {
      // Beside a later page of its lane it needs no slow end.
      const beside = lane.some((p) => p.start > page.start && p.start < page.end && p.end > page.end);
      page.gone = after(page, i).reduce((gone, next) => Math.min(gone, next.from), page.end + (beside ? HANDOVER : leave));
      page.fade = Math.min(page.end, page.gone - Math.min(page.handed ? quick : 0.1, (page.gone - page.due) / 2));
    });
  }
  return pages.sort((a, b) => a.from - b.from || a.lane - b.lane);
}

/** Pages that must share out the picture: those that show together, and all pages of a line, so that its letters keep their size. */
function passages(pages) {
  const all = [], last = new Map(pages.map((p) => [p.line, p.from]));   // of each line, when its last page comes
  let until = -Infinity, more = -Infinity;
  for (const page of pages) {
    if (page.from >= until && page.from > more) all.push([]);
    all.at(-1).push(page);
    until = Math.max(until, page.gone);
    more = Math.max(more, last.get(page.line));
  }
  return all;
}

/** Gives each block of `tall(page)` the first free place: the lead from the floor up, the others from the top down. Null when one finds none. */
function places(pages, tall, { foot, top: roof }) {
  const found = [];
  let showing = [];
  for (const page of pages) {
    showing = showing.filter((b) => b.gone > page.from);
    const height = tall(page), free = (y) => y >= foot - 1e-9 && y + height <= roof + 1e-9 && showing.every((b) => y + height <= b.y + 1e-9 || y >= b.y + b.height - 1e-9);
    const y = page.lane ? [roof, ...showing.map((b) => b.y)].map((top) => top - height).sort((a, b) => b - a).find(free)
      : [foot, ...showing.map((b) => b.y + b.height)].sort((a, b) => a - b).find(free);
    if (y === undefined) return null;
    showing.push({ y, height, gone: page.gone });
    found.push(y);
  }
  return found;
}

/** The largest letters with which every page of a passage has a place. */
function settle(pages, across, settings, least) {
  const { foot, top, gap, largest, most_rows } = settings;
  const widest = (page) => page.words.reduce((most, w) => Math.max(most, w.width), 0);
  for (let lead = wanted(0, largest, settings); lead > least; lead *= 0.94) {
    const height = (page) => (page.lane ? Math.max(least, Math.min(wanted(page.lane, largest, settings), lead * 0.6)) : lead);
    const rows = pages.map((page) => (widest(page) * height(page) <= across ? fill(page.words, across / height(page), gap).length : Infinity));
    if (rows.some((n) => n > most_rows)) continue;
    const count = new Map(pages.map((page, i) => [page, rows[i]])), found = places(pages, (page) => count.get(page) * height(page), settings);
    if (found) return pages.map((page, i) => ({ ...page, y: found[i], height: height(page) }));
  }
  // Blocks of one size always find a place while there are no more of them than fit. Only more voices than there are lanes get lower rows.
  let most = BLOCKS;
  for (const page of pages) most = Math.max(most, pages.filter((p) => p.from <= page.from && p.gone > page.from).length);
  const height = (top - foot) / (2 * most), found = places(pages, () => 2 * height, settings);
  return pages.map((page, i) => ({ ...page, y: found[i], height }));
}

/**
 * Finds a place for the `printed` words of every line of `score.text`, in a picture `aspect` times as wide as it is high. `measure(text)` gives the
 * width of a word in rows, and `split(text)` the parts it may be cut into, or the whole word if it may not be cut.
 * `settings` are your own margins, letter sizes and times: see `DEFAULTS`. The answer holds all of them, so `standing` goes by the same ones.
 *
 * `least` is the lowest row there is when no more than five pages show at once. `handed` counts pages that end a little early for a next line that only touches theirs, `hurried` lines whose pages give way sooner for want of room, `crowded` pages with rows below `least`, and `squeezed` rows made lower because one uncut word is wider than the picture.
 * `turned` counts labels whose words fill several pages that follow each other, and `at_once` those whose pages show together because their time is too short for that.
 *
 * `blocks` holds every page of the song. The words in its `rows` are in reading order, and adding up their widths does not place them:
 * in a line of two directions some run the other way. `standing` turns them into places, so take the places of single letters from there.
 */
export function arrange(lines, { measure, split, aspect, settings: own }) {
  const { settings, least } = settled(own), { side, gap, glance } = settings, across = 2 * side * aspect, limit = Math.min(glance, across / least);
  const count = { turned: 0, at_once: 0 }, cut = handOver(lines.flatMap((line, i) => pagesOf(line, i, limit, { measure, split }, gap, count)), lines, settings), low = (page) => page.height < least - 1e-9;
  const set = (list) => passages(show(list, settings)).flatMap((passage) => settle(passage, across, settings, least));
  let pages = set(cut), squeezed = 0;
  // Rather than make everybody's letters lower, pages give way to the next one of their lane a little sooner.
  const crowd = new Set();
  for (let before = -1; crowd.size > before && pages.some(low);) {
    before = crowd.size;
    for (const page of pages) if (low(page)) crowd.add(page.line);
    if (crowd.size > before) pages = set(cut.map((p) => (crowd.has(p.line) ? { ...p, ...p.soon } : p)));
  }
  const blocks = pages.map(({ words, ...page }) => {
    const rows = even(words, words.reduce((most, w) => Math.max(most, w.width), across / page.height), gap);
    squeezed += rows.filter((row) => widthOf(row, gap) * page.height > across + 1e-6).length;
    return { ...page, rows };
  });
  return { blocks, across, settings, least, crowded: blocks.filter(low).length, handed: cut.filter((p) => p.handed).length, hurried: crowd.size, squeezed, ...count };
}

/**
 * Every word that shows at `time`: `{text, line, row, x, y, width, height, from, start, end, fade, gone, light}`, from its lower left corner.
 * `size` makes letters smaller where they stand. All times are seconds of the song:
 *
 * - `from`, `fade` and `gone` are those of its page, which begins to come, begins to leave and is out of the picture then.
 * - `start` and `end` are those of the word, as the song has it. The pieces of a word too wide for a row share its time out, and so do the pages that words of one label fill. A page that makes room for the next line can leave before the `end` of its
 *   last word, by `touch` and a tenth of a second at most, or by more when `hurried` says so. What must be finished in the picture is finished by
 *   `Math.min(end, fade)`.
 * - `light` is one use of them: the page comes and goes, and the word lights up at `start`. Leave it out for words that arrive or leave in a
 *   way of their own.
 *
 * `after` is for words that stay behind, such as those that sink or burn down: pages are given for so many seconds after `gone`, with a
 * `light` of 0. Only until `gone` does a page have its place to itself. After that it can lie on top of words that are being sung.
 */
export function standing({ blocks, across, settings, least }, time, size, after = 0) {
  return blocks.filter((b) => time > b.from && time < b.gone + after).flatMap(({ line, lane, rows, turned, y, height: most, from, coming, fade, gone }) => {
    const shown = time < gone ? ramp((time - from) / coming) * (1 - ramp((time - fade) / (gone - fade))) : 0, step = Math.min(most, Math.max(least, wanted(lane, size, settings)));
    return rows.flatMap((words, row) => {
      const wide = widthOf(words, settings.gap), height = Math.min(step, across / wide), offsets = along(words, settings.gap);
      return words.map((w, i) => {
        const at = (offsets[i] - wide / 2) * height, width = w.width * height;
        return { text: w.text, line, row, x: turned ? -at - width : at, y: y + (rows.length - 1 - row) * step, width, height, light: shown * (0.22 + 0.78 * ramp((time - w.start) / 0.09)),
          from, start: w.start, end: w.end, fade, gone };
      });
    });
  });
}
