import { expect, test } from 'bun:test';
import { buildCues, toSrt, toTtml, type Cue } from 'lyricsync/formats';
import { cues, languages } from '../src/subs';
import { LANGUAGE_TRACKS, LEAD, lineAt, showGroups, TAIL, type SubLine, type SubTrack, type Subtitles } from '../../../app/src/subtitles';

// one line, "ko nichi" over "今日": the Japanese units are sung inside the romaji words
const subs: Subtitles = {
  tracks: [
    { id: 'en', label: 'English', joiner: ' ', lines: [{ start: 10, end: 12, tokens: [['Today', 10, 12]] }] },
    { id: 'romaji', label: 'Romaji', joiner: ' ', lines: [{ start: 10, end: 12, tokens: [['ko', 10, 11], ['nichi', 11, 12]] }, { start: 20, end: 21, tokens: [['hey', 20, 21]] }] },
    { id: 'ja', label: '日本語', joiner: '', lines: [{ start: 10, end: 12, tokens: [['今', 10, 11], ['日', 11, 12]] }] },
  ],
};

const text = (rows: Cue['rows']) => rows.map((r) => r.map((x) => (x.state === 'gap' ? x.text : `${x.state[0]}:${x.text}`)).join('|'));

test('a song with a lyric map has an English and a Japanese language', () => {
  expect(languages(subs)).toEqual(['en', 'ja']);
  expect(languages({ tracks: [subs.tracks[0]!] })).toEqual(['en']);
});

test('the Japanese cues have the romaji row above the Japanese row, lit by the same time', () => {
  const cs = cues(subs, 'ja');
  const at = (t: number) => cs.find((c) => c.start <= t && t < c.end)!;
  expect(text(at(10.2).rows)).toEqual(['s:ko| |p:nichi', 's:今|p:日']);
  expect(text(at(11.5).rows)).toEqual(['d:ko| |s:nichi', 'd:今|s:日']);
  // after the last token the line stays white for the tail, then the cue ends
  expect(text(at(12.3).rows)).toEqual(['d:ko nichi', 'd:今日']);
});

test('no coloured run starts or ends with a space: the space between two runs is a gap of its own', () => {
  for (const lang of ['en', 'ja']) {
    for (const c of cues(subs, lang)) {
      for (const row of c.rows) {
        for (const run of row) if (run.state !== 'gap') expect(run.text).toBe(run.text.trim());
        expect(row[0]!.state).not.toBe('gap');
        expect(row[row.length - 1]!.state).not.toBe('gap');
      }
    }
  }
});

test('a line shows before its first token and a line with no Japanese is one row', () => {
  const cs = cues(subs, 'ja');
  expect(cs[0]!.start).toBeCloseTo(9.75);
  expect(text(cs[0]!.rows)).toEqual(['p:ko nichi', 'p:今日']);
  const hey = cs.filter((c) => c.start >= 19);
  expect(text(hey[0]!.rows)).toEqual(['p:hey']);
  expect(hey.every((c) => c.rows.length === 1)).toBe(true);
});

test('cues do not overlap and none runs past the end of the film', () => {
  const cs = cues(subs, 'ja', 20.5);
  for (let i = 1; i < cs.length; i++) expect(cs[i]!.start).toBeGreaterThanOrEqual(cs[i - 1]!.end - 1e-9);
  for (const c of cs) {
    expect(Math.abs(c.start * 100 - Math.round(c.start * 100))).toBeLessThan(1e-6);
    expect(Math.abs(c.end * 100 - Math.round(c.end * 100))).toBeLessThan(1e-6);
  }
  expect(cs[cs.length - 1]!.end).toBe(20.5);
  expect(cues(subs, 'ja', 9).length).toBe(0);
});

test('the files carry the state as colour and escape the text', () => {
  const cs: Cue[] = [{ start: 3661.5, end: 3662, rows: [[{ text: 'a & b', state: 'sung' }, { text: ' ', state: 'gap' }, { text: '<c>', state: 'pending' }]] }];
  expect(toSrt(cs)).toBe('1\n01:01:01,500 --> 01:01:02,000\n<font color="#FFD84A">a &amp; b</font> <font color="#A0A0A0">&lt;c&gt;</font>\n');
  const ttml = toTtml(cs, 'ja');
  expect(ttml).toContain('xml:lang="ja"');
  expect(ttml).toContain('<p begin="01:01:01.500" end="01:01:02.000" xml:space="preserve"><span tts:color="#FFD84A">a &amp; b</span> <span tts:color="#A0A0A0">&lt;c&gt;</span></p>');
});

test('a language that the project has no tracks for is an error that lists the languages', () => {
  expect(() => cues({ tracks: [subs.tracks[0]!] }, 'ja')).toThrow('languages: en');
});

// ------------------------------------------------------------------ the player and the files show the same line

const line = (text: string, start: number, end: number): SubLine => ({ start, end, tokens: [[text, start, end]] });
const en = (...lines: SubLine[]): Subtitles => ({ tracks: [{ id: 'en', label: 'English', joiner: ' ', lines }] });

/** Song pairs of English lines A and B (all times whole centiseconds), and a Japanese song with a line that has no Japanese row. */
const songs: Record<string, Subtitles> = {
  'no gap': en(line('A', 1, 2), line('B', 2, 3)),
  '100 ms gap': en(line('A', 1, 2), line('B', 2.1, 3)),
  '250 ms gap': en(line('A', 1, 2), line('B', 2.25, 3)),
  'overlap': en(line('A', 1, 2.5), line('B', 2, 3)),
  'short gap after the tail': en(line('A', 1, 2), line('B', 2.98, 3.5)),
  'japanese rows': {
    tracks: [
      { id: 'en', label: 'English', joiner: ' ', lines: [line('Today', 10, 12)] },
      { id: 'romaji', label: 'Romaji', joiner: ' ', lines: [{ start: 10, end: 12, tokens: [['ko', 10, 11], ['nichi', 11, 12]] }, line('hey', 12.5, 13), line('yo', 13, 14)] },
      { id: 'ja', label: '日本語', joiner: '', lines: [{ start: 10, end: 12, tokens: [['今', 10, 11], ['日', 11, 12]] }, line('よ', 13, 14)] },
    ],
  },
};

const rowText = (row: Cue['rows'][number]) => row.map((r) => r.text).join('');
const lineText = (l: SubLine, t: SubTrack) => l.tokens.map((k) => k[0].trim()).filter(Boolean).join(t.joiner);

for (const [name, song] of Object.entries(songs)) {
  test(`the player and the caption file show the same lines (${name})`, () => {
    for (const lang of languages(song)) {
      const tracks = LANGUAGE_TRACKS[lang]!.map((id) => song.tracks.find((t) => t.id === id)!);
      const cs = cues(song, lang);
      // the cue times are whole centiseconds: look between them
      for (let t = 0.005; t < 16; t += 0.01) {
        const player = tracks.flatMap((tr) => {
          const l = lineAt(tr, t, song.tracks);
          return l ? [lineText(l, tr)] : [];
        });
        const file = cs.find((c) => c.start <= t && t < c.end)?.rows.map(rowText) ?? [];
        if (JSON.stringify(player) !== JSON.stringify(file)) throw new Error(`${lang} at ${t.toFixed(3)} s: player ${JSON.stringify(player)}, file ${JSON.stringify(file)}`);
      }
    }
  });
}

test('a sung line stays until its last token ends: the next line waits for it', () => {
  const at = (song: Subtitles, t: number) => lineAt(song.tracks[0]!, t)?.tokens[0]![0] ?? null;
  expect(at(songs['no gap']!, 1.8)).toBe('A');
  expect(at(songs['no gap']!, 2)).toBe('B');
  expect(at(songs['100 ms gap']!, 1.9)).toBe('A');
  expect(at(songs['100 ms gap']!, 2)).toBe('B');
  expect(at(songs['250 ms gap']!, 2)).toBe('B');
  expect(at(songs['overlap']!, 2.2)).toBe('A');
  expect(at(songs['overlap']!, 2.5)).toBe('B');
  // the lead of the first line and the tail of the last line
  expect(at(songs['no gap']!, 0.74)).toBeNull();
  expect(at(songs['no gap']!, 0.75)).toBe('A');
  expect(at(songs['no gap']!, 3.69)).toBe('B');
  expect(at(songs['no gap']!, 3.7)).toBeNull();
  // a gap under 50 ms after the tail is closed
  expect(at(songs['short gap after the tail']!, 2.71)).toBe('A');
  expect(at(songs['short gap after the tail']!, 2.73)).toBe('B');
});

test('the Japanese track ends a line where the Japanese file does, also before a line that has only romaji', () => {
  const song = songs['japanese rows']!;
  const ja = song.tracks.find((t) => t.id === 'ja')!;
  expect(lineAt(ja, 12.2, song.tracks)?.tokens[0]![0]).toBe('今');
  expect(lineAt(ja, 12.3, song.tracks)).toBeNull();
  expect(showGroups(song.tracks.slice(1)).map((g) => [g.start, g.end, g.rows.length])).toEqual([[9.75, 12.25, 2], [12.25, 13, 1], [13, 14.7, 2]]);
});

test('the caption files keep the cues that buildCues of lyricsync makes from all the groups at once', () => {
  for (const song of Object.values(songs)) {
    for (const lang of languages(song)) {
      const groups = showGroups(LANGUAGE_TRACKS[lang]!.map((id) => song.tracks.find((t) => t.id === id)!))
        .map((g) => g.rows.map(({ track, line }) => ({ start: line.start, end: line.end, tokens: line.tokens, joiner: track.joiner })));
      expect(cues(song, lang)).toEqual(buildCues(groups, { lead: LEAD, tail: TAIL }));
    }
  }
});

test('no cue runs past the limit after the times are made whole centiseconds', () => {
  const one = en({ start: 1, end: 2, tokens: [['a', 1, 1.003], ['b', 1.003, 2]] });
  const end = (limit: number) => cues(one, 'en', limit).at(-1)!.end;
  expect(end(1.456)).toBe(1.45);
  expect(end(1.46)).toBe(1.46);
  expect(end(1.4599)).toBe(1.45);
  expect(end(1.46 - 1e-9)).toBe(1.45);
  expect(end(1.13)).toBe(1.13);
  expect(end(1.009)).toBe(1);
  for (const limit of [0.9, 1.004, 1.009, 1.456, 1.46, 2.5]) {
    for (const c of cues(one, 'en', limit)) {
      expect(c.end).toBeLessThanOrEqual(limit);
      expect(c.end).toBeGreaterThan(c.start);
    }
  }
});
