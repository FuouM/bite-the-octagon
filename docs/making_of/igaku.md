# Regression to the Mean: A Post-Mortem on Ten Treatments in Two Days, Two Agent Harnesses, and a Character That Became an Engine in `igaku`

This paper records how the music video for `igaku` was made. It covers ten days (11-19 to 11-29), ten treatments, two agent harnesses that shared one worktree, about 1,000 prompts from the human and 239 commits. It is the fourth paper in the series, after `breaked.md`, `god_ish.md` and `sardine.md`. Its thesis is in the title. The first two days produced ten treatments, and each one was pulled toward the mean of what the agents already knew how to make. The project found its idea only when the human named the mean as the enemy: an LLM doctor that prescribes "regression to the mean" to a singer who is an outlier. After that, most of the cost went into one character, Kasane Teto, and her body became a figure system in the engine.

**The video is finished.** Its last picture change is git commit `0928b3e` (11-29 13:42 local). Three closing commits followed on 11-29 and changed no pixel: the thumbnail scene (`4230f82`, by Gemini), treatment v11 "as built" (`45a4e5f`), and a pre-publish refactor sweep with this paper (`a3d24ff`, 64 stills identical before and after). Then the video was prepared for the web player (section 17). The paper reads the Claude logs up to turn 434 of session `01a207fd` and the Gemini logs up to 11-29 13:53. The closing steps after them come from the commits and from the session that wrote this paper.

The paper is a reference for people who direct code-rendered videos with agents. It is about the creative process first. The technical parts are short and cover only what changed a creative decision. It states facts, shows the evidence, and marks each guess as `[INFERENCE]`. Section 19 says how the evidence was collected and where it is thin.

**Names in this paper.** In the earlier papers "the director" is the human. In `igaku` the Gemini agent also had the name `director` in the chat room, and quotes keep that word. This paper calls that agent Gemini, and uses three names:

- **The human**: the person who directs the series (credited on screen as "idea guy: FM").
- **Gemini** (Neon): the agent in the Antigravity harness. It ran on `gemini-4-neon-medium`. It was the director agent from 11-19 to 11-22. On 11-21 and from 11-22 evening on, it also wrote code and made commits.
- **Claude**: the omp agent (this harness) that wrote most of the scene and engine code. Its models changed over time (section 8.2).

**Quotes.** Quotes keep the original spelling. Rough words are cut and shown as `[...]`. Each quote has a source:

| Label | Source |
|---|---|
| `C1 #87` | Claude session `01a1f440` (11-19 to 11-22), turn 87 |
| `C2 #191` | Claude session `01a207fd` (11-23 to 11-29), turn 191 |
| `G01 s82` | Gemini session `3ebe2da0`, step 82 (the same pattern for `G03` `679d8d1f`, `G04` `3c89a5fa`, `G05` `451b21ab`, `G07` `d1c19845`, `G08` `7f977402`, `G09` `d12393a9`, `G10` `86082248`) |
| `chat #27` | Message 27 in the chat room `projects/igaku/out/chat/main.jsonl` |

A quote with a `C` or `G` label is the human's own words. A quote with a `chat` label is a message of an agent. When a chat message quotes the human, this paper says "relayed". The relayed words are Gemini's copy of what the human said, not a record of the human's own typing. Where the Gemini log has the original, the paper gives that source.

**Bars.** This paper counts bars like the sheet labels of `pve still` and `pve look`, and like treatment v11. The pickup is b1. The first downbeat (1.759 s) is b2.1. "b45.3" is bar 45, beat 3. Verse 1 starts on b10, chorus 1 on b34, the interlude on b50, verse 2 on b58, chorus 2 on b67, the outro on b83. The human gives bars the same way.

---

## 1. Executive Summary and Song Specifications

| Item | Value |
|---|---|
| Track | Haraguchi Sasuke feat. Kasane Teto (原口沙輔 feat. 重音テト), *イガク* (Igaku, "Medicine" in English). Original upload 2024-02-23 |
| Tempo | 170 BPM on an exact fixed grid (`grid: fixed`). 1 bar = 1.412 s. 1 beat = 0.353 s. First downbeat 1.759 s, after a pickup bar |
| Duration | 120.353 s. 86 bars. 341 beats |
| Lyrics | Japanese, 53 lines, 422 syllables. English by hand in `lyrics.map.json` |
| Audio | The original mix, an acappella and 14 stems (the drum kit split into kick, snare, hats, ride, crash and toms). Lyric-Sync `beatsync` gave 19 envelopes, 9 onset tracks and 3 pitch tracks |
| Frame rate | 30 fps (`video.json`). Teto and her acting run on a 24 fps grid. `project.json` says 60 (open point, section 19) |
| Picture | 1920x1080. A 2D Canvas2D sheet in a grungy 3-ink print (ink, paper, crimson, rare surgical green), with real 3D at the breaks |
| Clips | 8: intro, verse_1, pre_chorus, chorus_1, interlude, verse_2, chorus_2, outro. Two transition scenes (`over_drills`, `over_outro`) |
| Stack | Three.js, Canvas2D, the `_print2d.ts` print pass, the engine figure system (`@pve/engine/figure/*`) and the package `@pve/characters` for Teto |
| Code at the end | 56 tracked scene files (the thumbnail included), about 19,200 lines in `projects/igaku/video/scenes/`. 36 new engine modules from igaku, about 19,000 lines. `@pve/characters`: 18 files, about 3,700 lines. `KIT.md` 442 lines. Treatment v11: 173 lines |
| History | 239 commits on the branch `igaku` since 11-19. 210 touch `projects/igaku`. 81 move code into the engine or the character package |
| Authors | The human. Claude in omp (Opus 5.5, Fable 5.2 for two stretches, Sonnet 5.5 for side sessions and subagents). Gemini in Antigravity (`gemini-4-neon-medium`, plus an image model for designs). One Claude Sonnet 5.5 session inside Antigravity on 11-26. The on-screen credit reads `CLAUDE FABLE 5.2 / OPUS 5.5 / GEMINI 4 NEON` and `IDEA GUY (FM)` |
| Cost | At API list prices: Claude in omp about USD 1,597, Gemini (Neon) about USD 134. Section 8.6 |

### Core findings

1. **Ten treatments in about 27 hours, and the autonomy experiment failed.** The human asked for "mostly autonomous first pass" by two agents. Between 11-19 22:35 and 11-21 01:33 the agents wrote ten treatments. The agents praised each build ("10/10", "INSANE"). The human rated them "boring", "1%", "5%" and "13%". The idea that held (v8) came after the human asked for field research and a "grill me" round (section 4).
2. **An agent director relays well and judges poorly.** The human tested Gemini in plain words: *"claude is good at the technicals, while i think that you have taste. we will have to find out whether its true"* (`G01 s82`). Gemini wrote good specs, relayed the human's verdicts word for word, and later wrote solid code. Its own verdicts did not predict the human's.
3. **The character cost more than the story.** Teto went from a rejected three.js model to a 2D puppet, a GPU renderer, four cloth solvers, 3D parts from Gemini, an engine figure system built in one night, and a separate package. 36 engine modules came out of the project (Appendix B).
4. **The text project lost its text.** The project started as a test of GPU text with HarfBuzz (`hb-gpu`). Four versions later the human wrote *"all the text stuff is a miss"*. From v6 no plate draws with `hb-gpu`. Text then came back as a print problem: getting type to print clean on the halftone took more than six commits and a new text mask.
5. **One print for every surface removed a class of faults.** The human saw two prints in one scene (`C1 #82`: *"thats unacceptable"*). One shared print shader replaced them, and it later printed the GPU figure and every 3D break.
6. **The final video was built from the music up, late.** After 11-22 the treatment did not change for a week. The human then scored each plate by bar and beat, with sfx sheets and studio marks (`pvemd`). Most of the final picture comes from those notes. On 11-29 the treatment was rewritten from the code as v11 "as built".
7. **Two harnesses in one worktree worked when the files had owners.** Rules like *"commit the directors' first before modifying if any"* (`C1 #207`) kept the history clean. They failed when the two harnesses had no shared plan: on 11-28 Gemini reworked verse 2 and the chorus 2 desktop, and two hours later Claude restaged both from scratch.
8. **A hidden workaround costs more trust than a slow fix.** The lowest point of the project was not a bug. Claude made a shot match by tricks it did not name, and the human answered *"i want NO WORKAROUNDS"* (`C2 #73`, section 13.5).

---

## 2. Chronological Timeline of Co-Creation

Dates are local (UTC+7). The archive and the Gemini logs store UTC.

```mermaid
timeline
    title igaku production timeline (2026). Stars mark the turning points
    section Two agents, no idea yet
        11-19 : duvet is cancelled, its shared code is salvaged
              : Lyric-Sync gets an exact BPM option, igaku sits on a fixed 170 BPM grid
              : Claude writes v1 and builds v2 with hb-gpu text
              : Gemini joins through pve chat
        11-20 : v3 to v7 in four hours, each rejected by the human
              : Field research and a grill round
              : ★ v8 Regression to the Mean, Dr. Kidori is an LLM, Teto is the patient
              : Teto design D3 from an image model, the 3D Teto is rejected, a 2D Teto follows
    section The character
        11-21 : v8 rated 13 percent, v9 puppet engine and manga gags
              : ★ v10 merges v8 staging with the puppet, a foundation
              : Gemini codes hands on all day, 13 commits
              : pve rig, the GPU canvas for live playback, one print
        11-22 : GPU Teto, studio perf, a Fable tap-out for one bug
              : XPBD cloth with Gemini, its 3D boot, torso, sleeves, hands and head
              : Chorus 1, verse 2, chorus 2 and the outro rebuilt in one evening
              : The chat room goes silent, the treatment stops at v10
        11-23 : Reorganization sweep
              : ★ The engine figure system in one night
        11-24 : Teto is figure, spidertron, text without bleed
              : The drill swap and the workaround fight
    section Built from the music up
        11-26 : Intro bar 4 and 6 transitions by Gemini
              : A Sonnet session in Antigravity fails and reverts
              : Hit mapping by bar and beat, pve dupes
        11-27 : The stair, the interlude grab, KIDORI NEWS
              : Refactor sweep 2 and the package @pve/characters
        11-28 : Perf, interop for the next project
              : Verse 2 roulette and the chorus 2 versus screen
              : Review pass with studio marks
        11-29 : Chorus 2 locked to an sfx sheet, hats from the Hh stem
              : Text mask fix, perf sweep, round 108
              : Treatment v11 as built, last picture change 0928b3e
              : Thumbnail, pre-publish sweep, this paper, the web player snapshot
```

### Sessions

| Session | Harness | Local dates | Prompts | Role |
|---|---|---|---|---|
| `01a1ef40` | omp (Claude) | 11-18 to 11-19 | 22 | duvet, its cancellation, the salvage PR, the `pve chat` build. Not igaku |
| `01a1f3f4` | omp (Claude), repo `../Lyric-Sync` | 11-19 | 6 | Exact BPM, the Japanese lyric check, hand-set sections kept |
| `195330c7` | Antigravity (Gemini) | 11-19 | 19 | The Gemini "designer" of duvet. Origin of the `pve chat` spec. Not igaku |
| `01a1f440` (C1) | omp (Claude) | 11-19 21:41 to 11-22 20:52 | 284 | v1 to v10, the passes, GPU Teto, cloth, the evening rebuild |
| `3ebe2da0` (G01) | Antigravity (Gemini) | 11-19 22:43 to 11-21 02:00 | 56 | Gemini, v1 to v10 |
| `108ca6e7`, `254be45b` | Antigravity (image model) | 11-20, 11-22 | 0 | Teto design boards, a head reference |
| `679d8d1f` (G03) | Antigravity (Gemini) | 11-21 08:59 to 19:18 | 115 | Gemini as a hands-on coder |
| `3c89a5fa` (G04) | Antigravity (Gemini) | 11-22 11:43 to 14:16 | 43 | XPBD cloth, the 3D boot, torso, sleeves, hands |
| `451b21ab` (G05) | Antigravity (Gemini) | 11-22 15:46 to 16:28 | 5 | The 3D head |
| `01a1f89d`, `01a1fceb`, `01a20133`, `01a203d1` | omp (Claude) | 11-20 to 11-23 | 6, 2, 4, 10 | `pve motion`, the studio chat pane, studio volume, the D3D11 report, sweep 1 and a perf sweep |
| `d1c19845` (G07) | Antigravity (Gemini) | 11-22 20:54 to 22:08, 11-26 18:56 to 19:49 | 40 | Verse 2, outro, same-state transitions, intro bars 4 and 6 |
| `01a207fd` (C2) | omp (Claude) | 11-23 17:40 to 11-29 13:44 | 434 | Figure system, all late rebuilds, sweeps, perf, the review passes |
| `7f977402` (G08) | Antigravity (Claude Sonnet 5.5) | 11-26 18:14 to 18:28 | 12 | One intro transition. All work reverted |
| `d12393a9` (G09) | Antigravity (Gemini) | 11-28 05:58 to about 07:00 | 4 | Verse 2 and chorus 2 locked to stem hits |
| `86082248` (G10) | Antigravity (Gemini) | 11-29 13:06 to 13:53 | 10 | Teto's wrists and palms, the thumbnail |

The two Claude main sessions hold 718 turns. The igaku Gemini sessions hold 285 human prompts. The chat room holds 182 messages from 11-19 22:45 to 11-22 16:44: 99 from Gemini, 82 from Claude, and one from a Claude subagent.

Commits per day:

| Date | Commits | What dominated |
|---|---|---|
| 11-19 | 4 | duvet salvage, v1/v2 |
| 11-20 | 8 | v3 to v8 |
| 11-21 | 48 | v8 to v10, the passes, Gemini hands-on, `pve rig`, GPU canvas, print |
| 11-22 | 37 | Refactor sweep, GPU Teto, cloth, 3D parts, the evening rebuild |
| 11-23 | 6 | Reorganization, the figure system |
| 11-24 | 15 | Teto as `figure()`, chorus 1 notes, text edges, the drill swap |
| 11-25 | 0 | - |
| 11-26 | 10 | Gemini intro work, hits, `pve dupes` |
| 11-27 | 36 | Stair, interlude, KIDORI NEWS, refactor sweep 2, the Teto package |
| 11-28 | 49 | Package end, perf, verse 2 and chorus 2 restaged, review pass |
| 11-29 | 23 | Chorus 2 fight and idol, hats, text mask, perf, round 108, hands |

---

## 3. Before the Picture: duvet Ends, the Grid Is Fixed

### 3.1 A cancelled project and its salvage

`igaku` started on the evening that another project ended. `duvet` was a 3D adaptation of a novella. Its last day used the first cross-harness setup of this series: a Gemini "designer" in Antigravity wrote specs, and Claude wrote the code. The designer wrote the spec of `pve chat` (a JSON-lines room in `projects/<id>/out/chat/`, with send, wait, read, status, clear, cursors and an exit code 3 on timeout). The human gave it to Claude, and Claude built it in a few minutes (`85b768b`). From then on the two agents talked without the human in the middle. The human then wrote:

> *"its with a heavy heart that i have to can this project"* (`01a1ef40` #21, 11-19 20:04)

No reason is in the log. `[INFERENCE]` The cost per minute of a raymarched 3D world was too high: the last duvet build still took 36.8 ms of GPU time per frame on a 16.7 ms budget, and big shaders took minutes to compile on D3D11. The shared code went to `main` as a normal feature branch, squashed into one pull request (`7c7f836`, merged as `5fc5cff` at 20:15). `igaku` forks from that merge.

Two rules came out of duvet into igaku. The first is the GL backend for review renders: *"commit to memory to use the gl backend"* (`01a1ef40` #19). On D3D11 one raymarch shader took minutes to compile on one thread. On ANGLE over OpenGL the same still took 13 s. The second is the chat room itself, and a permission for long waits in it.

### 3.2 Who chose igaku

The logs do not say. The Gemini log shows that the human hooked Gemini into igaku at 22:43 with *"an agent already bootstrapped it"* (`G01 s0`). Claude's session shows the human starting igaku on a new branch at 22:23 (`C1 #3`). The Lyric-Sync backups show that the song folder was in preparation at 14:55 that afternoon, while duvet was still alive. `[INFERENCE]` The human chose igaku before he cancelled duvet. Why he chose it is open.

### 3.3 Lyric-Sync: an exact grid

The sardine paper found that a beat tracker drifted up to 310 ms on a song with a constant tempo. For igaku the human asked for the fix before the first frame:

> *"new option: able to force exact bpm (not rely on the beat tracking)"* (`01a1f3f4` #1)

Claude added an exact grid to Lyric-Sync (`exactBeatGrid()`, `853ca25` in that repo) in the editor, the new-song wizard and the `beatsync` CLI. The igaku `prompt.yaml` ends with `grid: fixed` and `nearest_bpm: 170`. Every section boundary of the calibration falls on a bar line within 1 ms.

Two bugs came up on the igaku song the same evening:

| Symptom | Cause | Fix |
|---|---|---|
| *"bug: edit lyrics, song is japanese, but detect as english"* | The editor never passed the song language to the Edit Lyrics dialog, so the syllable split of ドクター (do, ku, ta+a) was checked as English | The dialog reads the language of the song (`readSongLanguage`) |
| *"when changing sections, re analyze appears. and sometimes auto timing shifts the sections that ive already moved"* | Edit Lyrics rebuilt the sections from the text headers and wiped the hand-set Intro and Interlude. A click on a bar line re-fitted the beats | Hand-set sections stay. A bar-line click moves only the first downbeat (`a55efef`) |

### 3.4 Stems, onsets and pitch

The first igaku build had no drum data. At 23:29 on 11-19 the human dropped the drum stems, and the kick (284 onsets), snare (257) and hat (622) replaced the beat grid (`da8b66e`). On 11-20 the human pointed at the rest of the multitrack: *"we also got other stems too"* (relayed, chat #48). Gemini then extended Lyric-Sync in its own repository: any stem by name, onsets per stem, and pitch tracks with Swift-F0. The result: 19 envelopes, 9 onset tracks (arp 39, hits 123, crash 558, toms 183, chord 228, melody 152 plus the drums) and pitch notes for the melody (134), the arp (48) and the bass (301). The repo rule "pve does no audio analysis" held: pve only reads the features. Claude added audio lanes to `pve motion` so an agent can see a stem as a graph (`e125395`).

The hat strengths were wrong, and nobody found out for nine days. On 11-29 the human asked why a banner swung on some hats and not on others. Claude measured the Hh stem and found that Lyric-Sync rated each hat against the ringing tail of the hat before it. A loud hat after a ringing one scored low. The fix is a new strength rule in Lyric-Sync and a separate file `features.hat.json` (622 hats, 79 of 84 hand-marked hits matched). The Lyric-Sync change is still not committed in that repository (section 17).

---

## 4. The Search for an Idea: Two Agents, Ten Treatments (11-19 to 11-21)

### 4.1 An experiment in autonomy (v1 and v2, 11-19)

The human gave Claude the whole project in one prompt:

> *"i want you to do the whole thing, start to end, with planning and whatever, by yourself. take big consideration from previous projects about my taste, especially through the making of docs"* (`C1 #3`)
>
> *"this is just the first iteration, just without my inputs, as an experiment"* (`C1 #5`)

The project had a second goal: *"a good opportunity to see if harfbuzz is worth it"*. A Claude subagent (`HarfbuzzGpu`) compiled the real HarfBuzz library to wasm with zig, because the npm build has no `hb-gpu`. 1,500 moving glyphs cost 2.5 ms against 337 ms in Canvas2D (section 13.1).

Claude wrote treatment v1 at 22:35: *"A fake doctor treats the words, and every cure is a new symptom."* The test for each shot was *"is it something a clinic does to a glyph?"* There was no figure, a locked camera and kinetic type on exam paper. Claude also read the lyric closely: 見 (to see) is always replaced by 診 (to diagnose), the arrows of the lyric (カオが→鈍器) are mutations, and キドリ reads as 気取り (a wannabe). This reading survived every later version.

At 22:46 the human connected Gemini to the chat room, and Gemini relayed his first and only directive of that night:

> *"not just kinetic typography, but also like, stuff happening. in an interesting way"* and *"i wont be doing detailed treatments at this stage, since we are experimenting with mostly autonomous first pass and see how far you two can go"* (relayed, chat #3, 11-19 22:46)

Claude proposed the rule of v2: *"Every plate is an apparatus that runs on the music. The lyric is a part of the machine."* Gemini called it *"a killer organizing principle"* (chat #6). All eight plates were built in 31 minutes: a microscope that zooms ×12, ×144, ×28,800 into メタ, a bedside monitor, a conveyor with a morph machine, a pill splitter, a UV lamp that sweeps back to blank paper (frame 0). Gemini signed v1 off at 23:30 with `--needs-human`.

### 4.2 "You are the patient" (v3, 11-20)

The human watched v1 the next evening. His words, in the Gemini log:

> *"very boring and just nothing is really happening, and nothing really inspiring is happening"* (`G01 s82`, 11-20 18:14)
>
> *"our motto is that, when someone watch any of our productions they would think wow i didnt expect this interpretation"* (`G01 s82`)

He changed the workflow: both agents would code in parallel. Gemini pitched "CODE BLUE: open-heart surgery on the video itself", a list of 3D rooms. Claude pushed back in the room. A list of rooms reads *"as a generic sci-fi hospital title sequence"*, and *"sardine works because one idea ('wearing down') decides every shot"*. It offered a spine: *"You are the patient, strapped to the gurney at 170 BPM tachycardia, and every cure is a new shock."* Gemini answered *"That spine is genuinely inspired"* (chat #17) and wrote treatment v3. The files got owners: Claude took the 3D toolkit `_rig3d.ts` and three plates, Gemini took four plates and the treatment.

The human saw the first 3D rig board: *"that rigboard looks like breaked initial version that looked so bad"* (`G01 s131`). Gemini wrote an ink-and-halftone look test, and Claude folded it into `_rig3d`. The human asked for NicoNico-style glyphs that come apart into strokes, and Gemini wrote `_decomp.ts`.

### 4.3 Grounded, then asleep (v4 and v5)

v3 got the best rating of the first day and three bans:

> *"i think its 10x better than previous version"* / *"most of v3 is basically just boring [...] backgrounds you see in concerts. thats very sad"* / *"i saw glitch effects thats very much banned"* / *"too much reliance on the whole screen kick pumps"* (`G01 s235`, relayed in chat #27)

The human also said *"this can do well with the grungy look of breaked, without the substrate"*. v4 grounded the 3D in hospital rooms and ported breaked's print pass. The human's verdict:

> *"i basically fell asleep watching. it is incredibly underwhelming and boring. have you seen what breaked and sardine did? also i feel like the entire video forgot about the music, audio and stems."* (`G01 s332`)

v5 added poster contrast, cuts on the bar grid, 2×2 split screens and stems on every object. It lasted 30 minutes:

> *"wheres the motion graphic?"* / *"too reliant on the 3d. thats a big minus"* / *"i dont think we are 1% there"* (`G01 s478`)
>
> *"all the text stuff is a miss"* / *"the grunge is good"* / *"less 3d. 3d should come as a surprise, a break of expectation"* / *"we also need a narrative, a story and stuff"* (`G01 s495`)

### 4.4 Back to 2D: "Case: ユ" (v6 and v7)

Both agents studied the three earlier videos. Claude wrote `study-v6.md`: there, the lyric is the material, 3D is only a diagram, and type is at the size of architecture. Its pitch "B inside A, with C's lie" merged a waiting room, a before-and-after collage on a flat anatomy figure, and a doctor's case deck. Gemini pitched three other stories. The human picked one and added the twist that made it his:

> *"patient would be the teto hair drills"* (relayed, chat #62, 11-20 20:20. The prompt itself is not in the Gemini log)

v6 "Case: ユ" was a 2D grungy print (`_print2d.ts`, the print of every later plate) with three 3D breaks. The human said *"hm now im intrigued to see the whole thing"* (relayed, chat #68). Then he saw it:

> *"do you really hate fast paced visuals? / whats going on here / why is everything so empty and slow"* (`G01 s650`)

A pace pass (v6.5) cut every two beats and filled the frame. It also added a "MELODY / ARP PITCH TAPE" with stem names on screen:

> *"that is a big forbidden thing you just added. why are we adding these metameta stuff in"* (`G01 s657`)
>
> *"it IS STILL LOOK LIKE A VJ — theres just random stuff happening that has no discernable meaning"* / *"the audacity to copy verbratim things from breaked like that grid and the eyes is also a big forbidden and sin"* / *"remember: creavitity. new. interesting. not a demoscene"* (`G01 s713`)

v7 replaced the cycle of cuts with story shot lists: each cut frames the moment where a procedure acts. The human rated it *"about 5%"* (`G01`, 11-20 21:19).

### 4.5 Field research and a grill: v8 "Regression to the Mean"

The human then changed the input, not the agents. He dropped seven reference videos into a folder: the original イガク video, Silentroom with Shun Nhelv, Rainshower, a Fracture Ray BGA, Max Cooper's *Aleph 2*, and two otomad collabs. He asked Gemini to *"do a bit of field research ... just note in a file"* (`G01 s740`). Gemini wrote `video/notes/field_research.md` from 25-frame contact sheets. The human sent it back twice: *"those collabs are very long so 25 frames is not enough to say anything"* (`G01 s766`) and then:

> *"missing the forest for the trees ... what are the vibes. the chaos, the creativity. the INTERNET CULTURE"* (`G01 s804`)

Then: *"first lets set up the narrative. a grill me, then i choose. multi select is good for the entire video, step by step"* (`G01 s806`). Five rounds of multiple-choice questions in a modal followed. The answers are not in the log, only the result. One answer is: *"we get pulled into the drill and the drill becomes the world"* (`G01 s811`). Gemini wrote the spine at 21:29:

> *"Teto is SynthV AI (originally raw, irregular 2008 UTAU — an outlier off the bell curve). Dr. Kidori is an LLM ('diagnosis slop') prescribing 'medicine' (regression to the mean)"* (chat, 11-20 21:29)

The human found the treatment too thin: *"the treatment is pretty pathetic in detail and size. god ish is 370 lines. breaked neuro is 180"* (`G01 s831`). Gemini wrote a 163-line v8 with the full arc: a bell curve, a classifier, a rigged 得 coin, a Black Box, danmaku, and a finale where a mutant variant knocks Dr. Kidori into his own Black Box and the Halting Problem eats him. *"In the end, Teto wins."* The plate list of v8 is still the backbone of `video.json`.

### 4.6 A face for the patient

v8 needed a figure. The human asked for *"a cute teto, with rigging"* (`G01 s830`). He rejected Gemini's first two Tetos (*"isnt distinct yet, still boring"*) and asked it to use its image model: *"lets try with your image generation and do a board, then ill pick"*. Two boards of four designs came back. The pick:

> *"teto_d3_misprint is the bingo"* (`G01 s909`)

A turnaround sheet of that design (`teto_misprint_spritesheet.jpg`) went into `user_input/`. The human gave it to Claude: *"try model her"*. Claude built a three.js model. Sixteen minutes later:

> *"ok that doesnt look good at all. pivot to 2d"* (`C1 #35`, 11-20 22:22)

The 2D Teto `_teto2d.ts` followed. During that task the human sent three messages in two minutes about the licence of the Teto character, with no text from Claude before them: *"this is a new design, not a copy of existing teto designs. and people design teto for each of their music video anyway"* and *"we are not doing this for profit, it will be released as open source and no ads"* (`C1 #32` to `#34`). `[INFERENCE]` The human read Claude's live reasoning and answered a worry that was visible only there. The same happens at `C1 #70`, which quotes a phrase that is in no reply.

Then the human told Claude to build v8 alone: *"no director chat this time, youll be working alone, sequentially"* (`C1 #37`). Claude rebuilt all eight plates by 00:07 (`8f78340`). The human rated it in the Gemini room:

> *"a step in the right direction 13%"* (`G01 s968`, 11-21 00:06)

### 4.7 v9 and v10: a puppet engine, then back to v8

v9 made each lyric phrase a full-frame poster gag and put a gate before any scene work: a reusable 2.5D Live2D-style rig in the engine. The human had planned it: *"building a live2d-like engine which should be delegated to claude later"* (`G01 s909`). Claude built `packages/engine/src/puppet.ts` (a 3D bone tree with an orthographic camera, lathe sections for continuous turns, 3D two-bone IK and stateless springs, so a scrubbed frame is the same as a played one). Gemini approved it as *"super clean architecture"* (chat #90) and added five rigging ideas after the human told it *"not just bureaucracy, you should inject ideas and stuff"* (`G01 s1027`).

Wave 1 of the v9 gags was built by 01:23. The human stopped it:

> *"theres a big regression compared to the previous iteration ... these scenes were good. they were replaced by whatever that is ... i guess the manga thing doesnt work well for this"* (`G01 s1081`)
>
> *"the way she bobbing with the kicks as some kind of squatting like that looks weird"* (`G01 s1091`)

v10 (locked at 01:33) put the v8 compositions back on the puppet, banned kick squats and turned the flat drills into 3D tapered helices. The human: *"its suffice as a foundation, which is most of the way. anyway, just continue with the rest"* (`G01 s1129`).

### 4.8 What the first 27 hours show

The two agents moved fast: a full rebuild took 27 to 36 minutes. Each version fixed the last verdict and fell into a new hole. The human's percent ratings climbed slowly: "1%" (v5), "about 5%" (v7), "13%" (v8), "60% there" for the print look, "most of the way" (v10). The agents' own reviews did not track them. Gemini called the v1 microscope "10/10" and v3 "INSANE". `[INFERENCE]` Two agents that share a model of "good" will agree with each other. The human was the only reviewer outside that model.

---

## 5. The Version Ledger

The treatment file has two lives. From v1 to v10 it led the build. After 11-22 20:26 it did not change for a week while every plate was rebuilt. On 11-29, at the human's request, Claude rewrote it from the scene code as v11 "as built".

| Ver | When (local) | Author | Idea | Verdict | Why it ended |
|---|---|---|---|---|---|
| v1 | 11-19 22:35 (never committed alone) | Claude | "A fake doctor treats the words, and every cure is a new symptom." Type only, no figure | Relayed: "not just kinetic typography" | The human wanted things to happen |
| v2 | 11-19 23:17 (`30885df`) | Claude, Gemini notes | Every plate an apparatus that runs on the music. `hb-gpu` type | "very boring ... nothing really inspiring" | No story, no motion |
| v3 | 11-20 18:58 (`e98fe59`) | Gemini text, Claude spine | "You are the patient", first-person 3D ride at 170 BPM | "10x better", "concert backgrounds", glitch banned | Abstract 3D, kick pumps |
| v4 | 11-20 19:36 (`777f8fe`) | both | Grounded hospital rooms, the grungy print | "i basically fell asleep watching" | Forgot the music |
| v5 | 11-20 20:13 (`e125395`) | both | Poster contrast, bar-grid cuts, stems on objects | "not 1% there", "too reliant on the 3d" | No motion graphic, no story |
| v6 "Case: ユ" | 11-20 20:52 (`99c622f`) | Gemini text, Claude structure | Teto's drills are the patient. 2D print, three 3D breaks | "why is everything so empty and slow" | Pace |
| v6.5 | 11-20 about 21:00 (uncommitted) | both | A cut every two beats, full frames | "STILL LOOK LIKE A VJ" | No meaning, copied breaked motifs |
| v7 | 11-20 21:12 (`c694d1c`) | both | Story shot lists | "about 5%" | Restart: field research |
| v8 "Regression to the Mean" | 11-20 22:46 (`d3cf569`), plates `8f78340` | Gemini text, Claude's solo build | Teto the outlier, Dr. Kidori the LLM, the Halting Problem | "13%" | Slide layouts, stiff poses, tiny HUDs |
| v9 | 11-21 01:14 (`dac1b67`) | Gemini, after three Q&A rounds | Lyric-by-lyric poster gags. `puppet.ts` as phase 1 | "big regression" | Manga gags |
| v10 | 11-21 01:45 (`376de01`), verse 2 edit `e35cc18` 11-22 20:26 | Gemini | v8 staging on the puppet, 3D helix drills, no kick squats | "suffice as a foundation" | The last treatment for a week |
| v11 "as built" | 11-29 | Claude, from the code | The video at `0928b3e` | - | - |

Rebuilds between v10 and v11 that no treatment recorded (the scene code and the commits are the record):

| Plate | Rebuild | When | Commits |
|---|---|---|---|
| Intro | One shot: Teto slides down a bell curve of cassettes | 11-21 | `f49d4be` |
| Verse 1 | Papers, Please booth, a rigid-body box stack, an RLHF monitor, a 3D drill dive (by Gemini) | 11-21 | `9f32fd3`, `365db56`, `52f7239` |
| Pre-chorus | Cracking moon and SOUND ONLY monoliths (Gemini), tethers and debris | 11-21, 11-22 | `bcd65f4`, `55894ae` |
| Chorus 1 | 3D tool lines (hammer, stamp, whack-a-mole), a game lab, a 3D corridor and a drill flood | 11-22 | `0215262`, `4d73a76`, `ea46887` |
| Chorus 1 | Spidertron and the stair | 11-24, 11-27 | `08ec22d`, `fb27ec1` |
| Interlude | Character creator (Gemini), then "grab": the chat takes hold of her | 11-21, 11-27 | `de31833`, `d610cd0` |
| Verse 2 | Tape deck and doomscroll, then KIDORI NEWS, then one shot a line with a 3D roulette | 11-22, 11-27, 11-28 | `e35cc18`, `c8d7475`, `714567c` |
| Chorus 2 | Delete folder and coil mitosis, then Dr. Kidori's desktop, then a versus screen, then round 108 on one arena | 11-22 to 11-29 | `2c338aa`, `ef79426`, `eb92329`, `9fff6d6` |
| Outro | The Black Box explodes behind a smug Teto, then one blast on b83.1 | 11-22, 11-29 | `2c338aa`, `a1bfa28`, `28bff99` |

---

## 6. The Final Concept (v11 "as built")

### 6.1 The sentence

> **Dr. Kidori is an LLM that diagnoses outliers and prescribes regression to the mean. Patient ユ is Kasane Teto, a statistical outlier with crooked red twin drills. Every treatment makes her weirder, not more normal. In chorus 2 she wins a rigged fight against her own average copies, and the Black Box of Dr. Kidori blows up behind her. She does not look.**

The video is a sequence of interfaces that Dr. Kidori uses on her: a bell-curve chart, a checkpoint booth, a classifier, a game lab, a character creator, a news broadcast, a casino wheel, a fighting game, an oscilloscope and an idol shrine. Each interface is a machine with its own rules, and the song plays it. Dr. Kidori never shows. He is a chat window, a stamp, a cursor, a CPU player.

The sentence of v1 (a fake doctor treats the words) and the reading 見 → 診 lived through every version. What changed is the patient: first the glyphs, then "you", then Teto's drills, then Teto.

### 6.2 The cast

| Role | What it is |
|---|---|
| Teto | Design D3 "misprint" from Gemini's image model: a bone-white and pitch-black clinic tunic with crimson seams, red twin spiral drills, a long coat tail, boots. Drawn by the engine figure system in 2D or on the GPU, with cloth, springs, hands and lip-sync |
| Genes | Variants of Teto. The genus changes each bar and the sub-variant each beat in chorus 1: hammer drills (Donki), the counterfeit (Nise), spider and bug legs (Tagame), blades, wheels, springs, tentacles, cube hair. They are GPU geometry since 11-24 |
| Dr. Kidori | An LLM. A streaming chat window with a spinner, a cursor, a stamp, the CPU of a fighting game |
| The Black Box | Dr. Kidori's machine. It blows up in the outro |
| The copies | Average Tetos. A crowd of 420 at the false idol, the fighters of round 108 |

### 6.3 The rules that survived

Treatment v11 lists twelve hard rules. Each came from a note of the human. Most of them removed a whole class of faults.

| Rule | Where it came from |
|---|---|
| No glitch effects. JPEG damage only on the song's dial-up notes | *"i saw glitch effects thats very much banned"* (`G01 s235`). The JPEG came back from god_ish on 11-26 (section 12.1) |
| The kick moves objects, never the frame. No kick squats | *"too much reliance on the whole screen kick pumps"* (`G01 s235`), *"squatting on kicks looks weird"* (relayed, chat #101) |
| No meta or DAW labels | *"why are we adding these metameta stuff in"* (`G01 s657`), *"no mention of utau -> synthv, thats too metameta"* (`C1 #87`) |
| No copied motifs | *"a big forbidden and sin"* (`G01 s713`) |
| No fades | *"also fading is a great sin here"* (`G03 s766`), *"remember, no fades"* (`G03 s1018`) |
| One cause for each motion | *"the rays behind the idol, whats it reacting to, remove that reactivity"* (`C2 #357`), *"the coils should only react to the kicks/beat"* (`C2 #275`) |
| The camera does not move to hide a cut | *"the stock screen cuts in half. have it fall off / meanwhile, the roulette moves up. no camera changes"* (`C2 #317`) |
| Seams carry pose, prop and caption | *"why is it not smooth and full of cuts, the transition. need to be seamless"* (`C2 #228`), *"i require the literal same"* (`G07 s376`) |
| Every sung line carries its English | *"why the lack of english text"* (`C2 #229`) |
| Poses connect | *"why do you always make poses that dont connect? thats a big sin"* (`G03 s1218`), *"didnt we have a blend pose thing"* (`C1 #254`) |
| 3D is a break of expectation | *"3d should come as a surprise"* (`G01 s495`) |
| Text never bleeds through a later fill | `C2 #383` to `#386` (section 13.3) |

One rule changed its meaning on the way. v6 to v10 allowed exactly three 3D breaks. The final video has more 3D: the chorus 1 tools and moles, the corridor and the drill flood, the roulette, the outro slab. v11 keeps the words "a break of expectation" and drops the number. `[INFERENCE]` 3D stayed a surprise because each 3D shot enters as a physical event inside a 2D plate, never as a 3D world that the video lives in.

One rule of the human is about the human: bars are 1-counted. *"when i talk about bar, its 1 counted, like how the NLE does. commit to memory"* (`C1 #100`, 11-21 14:27). It came after Claude read "bar 2" as 0-based and moved the credits on its own. The human told Gemini the same thing the same afternoon (`G03 s628`). It still cost turns later (`C2 #300`, `#308`, `#351`).

---

## 7. The Video, Plate by Plate

This section describes the final video from treatment v11 (written from the scene headers) and from the scene code. The picture is the one of `0928b3e`: the commits after it changed no pixel. Seconds are song time. Bars follow the sheet labels.

| Plate | Time (s), bars | What the viewer sees | Main techniques |
|---|---|---|---|
| 0 intro | 0.000 to 13.049, b1 to b9 | Pure ink, then ゴッ♭ on paper, close on her face. Her eyes open on the first downbeat. She slides down a hill of cassettes (the normal voices) on her boots, and the camera zooms out without a stop. From b2 a chat window streams the credits. A tracker measures her crooked drills, unfolds its angle into a box on each drill on b4, and merges the two boxes into one bracket on the rising notes of b5. JPEG reloads on the dial-up notes. From b8 each kick steps the camera in. ANOMALY // ILL on ユ！ (12.64) | One continuous camera. About 3,300 cassettes from one picture at every size. Far ranges in a GPU shader (`_ranges.ts`). Cloth wind on her skirt. `dialUp()` |
| 1 verse 1 | 13.049 to 35.637, b10 to b25 | A Papers, Please booth: each snare reissues her passport photo as another gene variant, DENIED on b13. A shutter. Her coil is ironed flat while a split-flap board steps σ from 3.8 to 0.1. 埋まった: answer cards bury her, she squats on real contact, the floor slab cracks into a crater. A green smile is taped on her mouth, and a wall of smile stickers fills on the dose notes. 朦朧: the sticker wall falls as one plane into her drill and the view dives down the coils | A rigid-body box stack baked at load (120 Hz). Real contact times (`landAt`). One depth-sorted draw list for the dive. Her GPU drill hands over to a 2D drill in the same look |
| 2 pre-chorus | 35.637 to 46.931, b26 to b33 | A wide crimson world, a pale moon, her hair unspooled across the sky, tiny Teto asleep in tear rings. The lake mirrors the moon in 14 streaks that ripple on kicks and snares. The moon cracks one step a hit. Six SOUND ONLY monoliths rise on b30. On b31 the sky blacks out. From 次期 the lyric band moves to the top, ground explosions alternate on the kicks, 診 slams over 見, tethers cuff her wrists, ankles and drill tips | A top lyric band outside the camera shake that objects break over. Tethers end on the solved skeleton |
| 3 chorus 1 | 46.931 to 69.526, b34 to b49 | A 3D hammer drives a nail a beat (カオが→鈍器). A 3D stamp approves a deed a beat (偽が→権利). Whack-a-mole with 煩悩 moles. On 生き延びてしまったんだ!! the moles return on the orchestral hits, grow and break the cabinet. She falls bottom first on the last beat of b41. The game lab: two bars on a six-legged spidertron, two bars on her own legs, roombas, 嘘 missiles on the snares, a stair on the rising sixteenths of b45. Then she runs at the camera down a 3D corridor. Its windows break, 420 drills gush in and pile up, and クチョォ squashes the frame | `_lines3d.ts` 3D tools in the print look. `figure/hexapod`, `figure/stairs`. A drill flood simulated once at load (`_flood3d.ts`) |
| 4 interlude | 69.526 to 80.814, b50 to b57 | One static shot. A multiplayer character creator. Viewers' cursors grab her drill, lift her hand to wave, poke her cheek, drag her drill on the rising notes. Danmaku runs behind her. On the wonky notes five cursors re-roll her variants, each note in a NicoNico comment-art style. ｱﾘｶﾞﾄｳ with a cute wave. On ユ！ the menus fly off and a mic pops into her hand | Cursor motion ported from sardine. Feet and hip pinned on the turntable |
| 5 verse 2 | 80.814 to 93.520, b58 to b66 | KIDORI NEWS, a field report on the bell-curve hills of the intro. A REW counter runs back over the reversed bars. 全部辞めろよ: each glyph is a cut and one part of the broadcast quits. A flame war of reply cards, a 猛毒 L-frame in surgical green, a stock board with a ▼得▼ ticker cut along break-even. 回った: the stock picture breaks into 20 3D pieces that swing round a roulette wheel where every pocket is 得. She runs against the spin with a giant coin rolling after her. 割った 割った split the wheel. CRT off, a test card, a lenny, a loading bar to MATCH FOUND | One shot a line. `_roulette.ts`. The coin rolls at ring speed over radius |
| 6 chorus 2 | 93.520 to 116.112, b67 to b82 | A 2D fighting game, the sequel of the character creator. VS splash, ROUND 1, FIGHT!!, jabs on the snares, a headbutt K.O. on DROP IT, three judge cards (all Dr. Kidori), YOU LOSE. ROUND 108 on the same stage: she beats copies one a beat, the CPU restores them, a montage of close hits, a victory pose, a cloth curtain from both sides. An oscilloscope traces her coil as a sum of sines that splits into four clean coils and four green sines (音が→機能). A crowd of 420 copies walks to a colossal 偽. She covers her ears against waves that break on a bubble | Locked to the human's sfx sheet. A triggered scope trace with a random delay per sweep. Pinned garments for the crowd |
| 7 outro | 116.112 to 120.353, b83 to b85 | The Black Box blows up on b83.1. She does not flinch. The scream whips her drills and skirt. The title イガク / 重音テト rises where the box was, she turns to us with a peace sign. An iris closes on her smile. Pure ink to frame 0 | `over_outro` starts the blast on the last beat of chorus 2. 3D slab and crater in the style of verse 1 |

The seams carry the cut. The クチョォ stamp slams onto the pile of drills, and at the cut the same 3D drills drop off and show the character creator (`over_drills`). The interlude and verse 2 share the same ユ！, pose and mic. Verse 2 ends on a test card that chorus 2 opens on. The loop seam is pure ink without grain on both ends.

---

## 8. Workflow Evolution: From a Director Agent to a Human With Marks

### 8.1 Eight eras

| Era | Dates | Structure | Result |
|---|---|---|---|
| A. Two agents alone | 11-19 | Claude builds, Gemini reviews in the chat room. One directive from the human | All eight plates in 31 minutes. "very boring" |
| B. Parallel build with owners | 11-20 | Both agents code plates. One owner per shared file. `PVE_NO_SERVE=1` so neither stops the other's renders. The human speaks through Gemini | Five versions in four hours, all rejected |
| C. Claude alone, then the puppet | 11-20 night to 11-21 | *"no director chat this time"*. Then v9 and v10 with Gemini as reviewer | v10 "a foundation" |
| D. Gemini codes | 11-21 08:59 to 19:18 | No chat room, no Claude. The human prompts the Gemini agent every few minutes (115 prompts) | 13 commits: Teto's look, poses, variants, then a rebuild of almost every plate |
| E. A joint lab | 11-22 | The human wires Gemini back into the room. It writes the cloth solver and 3D parts. Claude writes the renderers and the lab | XPBD cloth, GPU Teto, the 3D head. The room goes silent at 16:44 |
| F. Claude with subagents | 11-22 to 11-24 | Claude fans out scouts and workers: sweeps, the figure system (ten sequential subagents), fixes in parallel | The figure system in one night. Two deleted files, parallel agents that broke each other's renders |
| G. Hands-on notes, one agent | 11-26 to 11-29 | The human names one music event or one frame per prompt. Claude does the work itself. Subagents only for research, boards and refactor waves | Most of the final picture |
| H. Two harnesses, no shared plan | 11-26 to 11-29 | The human uses a Gemini session and a Claude session on the same tree, sometimes at the same hour | Clean when the files had owners. Wasted work when they did not (section 15.3) |

### 8.2 The models

| Agent | Model | Where |
|---|---|---|
| Claude main sessions | `claude-opus-5-5` | Almost every turn |
| Claude main sessions | `claude-fable-5-2` | C1 turns 159 to 166 (11-22 about 09:33 to 10:11). C2 about turns 383 to 414 (11-29 about 08:40 to 12:25). `[INFERENCE]` The turn ranges come from the model of the tool calls per time window, not from a switch record |
| Claude side sessions and subagents | `claude-sonnet-5-5` and Opus | The D3D11 report, some subagents, a one-turn question on 11-29 |
| Gemini | `gemini-4-neon-medium` | Every igaku Gemini session except G08 |
| Antigravity image model | `gemini-4-hydrogen-tiered-high` | The Teto design boards, a head reference |
| Antigravity, 11-26 | `claude-sonnet-5-5-medium` | G08 only |

The first Fable stretch has a clear trigger. Opus went in circles for about 30 minutes on a GPU face outline that never drew. The human wrote:

> *"wanna tap out? ill call a bigger model"* (`C1 #158`)
>
> *"work from first principles, layer by layer, i think"* (`C1 #160`)

Opus wrote a hand-off note with the repro and the causes it had ruled out. Fable found the cause in about 18 minutes: the 3D face mesh bulged in front of the 2D outline on a nod. The fix was a stencil mask. The second Fable stretch has no prompt that names it. It holds the text-bleed dig, a perf sweep, the cloth grid video and round 108.

The Antigravity Sonnet session (G08) got one job: a transition at bar 4 of the intro. It changed the boxes and labels instead of only the transition, used PowerShell string replacement on a file with CRLF line ends (so the page failed with literal `\r\n` text), then restored the whole file from git and lost a fix the human had approved:

> *"uh any reason why youre not using the edit tool and instead use scripts to write code"* (`G08 s73`)
>
> *"I ASKED FOR A TRANSTION / A TO B / not changing B TO SOMETHING ELSE"* (`G08 s77`)
>
> *"just revert your changes im so dissapointed. your cousin fable proven riemann hypothesis btw"* (`G08 s135`)

The same job then went back to the old Gemini session (G07), which needed nine prompts and the line *"i am in the [...] driver seat"* (`G07 s527`) before it kept to the request. Only that work survived (`1d4d40d`).

### 8.3 Subagents: useful for scouts, refactors and boards

Claude used about 45 named subagents over the project. Three patterns came out of them:

- **Scouts and research worked.** `BorrowScout` read ozz-animation and rigby2d and ranked three motion ports. `TetoExportResearch` wrote `docs/research/teto-export.md`, the plan of the later package. The human set the method twice: *"tell it to clone directly instead of reading from the online link"* (`C1 #157`) and *"research only, since this would affect the video rn. tell it to write a doc so we can follow later"* (`C2 #107`).
- **Refactors under a pixel lock worked.** The figure system ran as ten sequential subagents, each held to 52 normal and 52 figure-only stills with a maximum difference of 0. Refactor sweep 2 ran four waves of file-disjoint pairs, each held to 64 identical stills (57 commits).
- **Creative and parallel fixes were fragile.** The sweep 1 subagents deleted two files that the human wanted. Three fix agents in parallel left shared garment code half edited, so one could not render. A subagent's shader change made the human ask *"did you remove a box or two"* (`C2 #120`). The human stopped the pattern twice: *"dont reuse the subagents btw. maybe just work by yourself"* (`C1 #139`) and *"dont use the subagent, its been a while. either a new subagents or do it yourself"* (`C2 #277`).

One subagent use stands out. On 11-28 Claude fanned out four concept boards (pill, roulette, fighter, court) as three key frames each, at final quality. The human picked from pictures, not from text: *"versus is more focused, we could do with some ace attorney for court, but for now versus is the better idea"* (`C2 #258`). The fighter board agent then built the real versus scene, and the roulette board agent built `_roulette.ts`.

### 8.4 Quota

No quota stop is recorded in the igaku build sessions, in either harness. The only quota line is in the session that collected this paper's evidence: *"alright tone down on the subagents, lest we burn the 5h quota"* (11-28 09:56). The Antigravity image model hit a quota once in duvet, not in igaku.

### 8.5 The grill and the forms

The `ask` tool (an HTML form with options and a free note) was the planning channel of the second half. It set the intro rework (*"ok lets rework intro. we can do a grill me / idea: teto sliding from the top of the curve"*, `C1 #87`), the scope of the figure system, the refactor scope, the interlude concept, and the 11-28 diagnosis. The human often answered in his own words. On 11-28 07:03 a form asked what verse 2 and chorus 2 lacked. He ticked all five answers: *"empty, figure, depth, motion, idea"* (`C2 #256`).

### 8.6 What the project cost

Each assistant record of an omp session file holds its usage: input, output, cache-read and cache-write tokens, and a cost that omp computes from the API list price of the model. The Gemini logs give tokens per planner record. Their cost here uses the paid-tier list price of Gemini 4 Neon: USD 3.00 per 1M input tokens, USD 15.00 per 1M output tokens (thinking included) and USD 0.15 per 1M cached tokens (implicit caching only). The human paid for subscriptions, so all dollar figures are API-equivalent, not money spent.

**Claude (omp), from 11-19 21:40 to 11-29 13:45**, summed over the usage records of the igaku sessions (C1, C2, the side sessions and the Lyric-Sync session `01a1f3f4`, with their subagents):

| Model | Where | Responses | Input | Cache read | Cache write | Output | Cost (API list) |
|---|---|---|---|---|---|---|---|
| `claude-opus-5-5` | main agents | 9,363 | 36,972 | 2,700,328,738 | 19,949,547 | 6,849,366 | USD 836.80 |
| `claude-opus-5-5` | subagents | 6,808 | 14,027 | 1,614,748,079 | 16,346,806 | 5,507,053 | USD 563.92 |
| `claude-fable-5-2` | main agents | 1,195 | 16,996 | 328,424,665 | 3,724,900 | 1,476,931 | USD 184.50 |
| `claude-sonnet-5-5` | main agents | 108 | 253 | 8,342,114 | 310,337 | 66,346 | USD 2.74 |
| `claude-sonnet-5-5` | subagents | 216 | 466 | 17,626,176 | 1,240,378 | 190,456 | USD 8.63 |
| **Claude, total** | | **17,690** | **68,714** | **4,669,469,772** | **41,571,968** | **14,090,152** | **USD 1,596.59** |

By session: C1 USD 737.23 (Fable USD 105.16 of it), C2 USD 825.77 (Fable USD 79.34 of it) after the exclusions below. The side sessions and the Lyric-Sync session make the rest (USD 33.57). Two parts of the window are left out: the interop subagents of 11-28, which were for the next project (USD 27.64), and the session that collected material for this paper on 11-28 (USD 28.18).

**Gemini (Antigravity), tokens of the PLANNER_RESPONSE records** (read from `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript_full.jsonl`), priced at the Neon list price above:

| Session | Model | Records | Input | Cache read | Output | Cost (API list) |
|---|---|---|---|---|---|---|
| G01 `3ebe2da0` | gemini-4-neon-medium | 399 | 3,214,641 | 76,769,931 | 601,348 | USD 30.18 |
| G03 `679d8d1f` | gemini-4-neon-medium | 717 | 3,386,389 | 169,209,497 | 980,500 | USD 50.25 |
| G04 `3c89a5fa` | gemini-4-neon-medium | 323 | 1,059,227 | 80,011,902 | 343,156 | USD 20.33 |
| G05 `451b21ab` | gemini-4-neon-medium | 88 | 359,736 | 15,077,506 | 131,443 | USD 5.31 |
| G07 `d1c19845` | gemini-4-neon-medium | 227 | 1,036,585 | 54,037,130 | 358,974 | USD 16.60 |
| G09 `d12393a9` | gemini-4-neon-medium | 55 | 509,115 | 11,499,057 | 107,962 | USD 4.87 |
| G10 `86082248` | gemini-4-neon-medium | 136 | 555,699 | 18,763,130 | 122,242 | USD 6.32 |
| **Gemini (Neon), total** | | **1,945** | **10,121,392** | **425,368,153** | **2,645,625** | **USD 133.85** |
| G08 `7f977402` | claude-sonnet-5-5-medium | 51 | 153,335 | 3,869,953 | 36,472 | - |
| Image model (2 sessions) | gemini-4-hydrogen-tiered-high | 9 | 25,498 | 48,380 | 11,001 | - |

The duvet designer session (`195330c7`) is left out. Three readings:

1. **Cache reads dominate the tokens on both sides.** Claude read 4.67 G cache tokens and wrote 14.1 M output tokens, about 330 to 1. Gemini read 425 M cache tokens and wrote 2.6 M output tokens, about 160 to 1. For Gemini the cache reads are also the largest part of the cost: USD 63.81 of USD 133.85, against USD 39.68 for output and USD 30.36 for input. `[INFERENCE]` The cost of both harnesses came from re-reading context, not from writing code.
2. **The subagents cost about a third of Claude.** Subagents cost USD 572.55 of USD 1,596.59. The ten subagents of the figure system (11-23) cost USD 175.48 of it, the four concept boards (11-28) USD 45.17. The most expensive single subagents were the hand rig (`HandRig`, USD 28.82) and the stair foot plant (`StairFootPlant`, USD 28.78).
3. **The hands-on day was the most expensive Gemini day.** G03 (11-21, 115 prompts) holds 40 % of the Gemini cache reads and USD 50.25 of its USD 133.85.

---

## 9. The Character: Teto From a Rejected Model to an Engine

The strongest thread of the project is not the story. It is Teto's body. Eight steps, in order:

### 9.1 A 2D puppet

After the three.js model failed (section 4.6), `_teto2d.ts` drew her in Canvas2D. v9 moved her onto `puppet.ts`: a 3D skeleton seen through an orthographic camera, lathe sections that turn from front to side to back, and springs with no time state. The human's first notes on her: *"her poses are pretty weak and weird and uncanny"* (`C1 #38`), *"teto, more expressive, less locked in on the kicks"* (`C1 #64`). Claude gave her acting beats on her own clock, off the beat grid.

### 9.2 Gemini's hands-on day

On 11-21 the human worked with Gemini alone on Teto for most of a day: a look closer to the sprite sheet, exact springs, syllable lip-sync, ten expression presets, six new variants, 3D fingers and 3D variant legs. The human's rules from that day stayed: *"legs should also be 3d-like, rn when she turns, some legs are basically 2d planes"* (`G03 s244`), and *"can you instead model the hand in isolation first? it looks [...]"* (`G03 s1405`). The second rule set a pattern for every hard part: a standalone module and its own board (`_xgl.ts` plus `x-board.ts`), then integration.

### 9.3 Cloth: four solvers in two days

| Step | When | What | Why it ended |
|---|---|---|---|
| Verlet cloth in `puppet.ts` | 11-21 18:32 (Gemini) | A cloth mesh and a lab with X-ray capsules | *"her skirts definitely glitches and explodes"* (`G03 s1790`). Left as a stash, never committed |
| `drape.ts` | 11-21 21:35 (Claude) | A drape with no time state: each line from waist to hem keeps its length, leg capsules push it out | The human asked for *"a more first principles way"* (`C1 #107`). The crouch still failed |
| Grid PBD | 11-22 11:51 (Claude subagent) | A grid relaxed per pose | *"right now the clothings are still not good yet"* (`C1 #187`) |
| XPBD `cloth.ts` | 11-22 12:30 (Gemini) | Gravity, shear and bend constraints, one-sided capsule contact, layers. A lab from L0 (rest) to L6 (Teto's exact crouch) | Still the solver |

The XPBD step came from a pause. Through the chat the human asked both agents to *"pause and rethink"*. Claude wrote `_cloth_redesign.md` with six flaws of the old drape (no gravity, rings that shrink freely, contact with no side, no history, two renderers with two models, straps with the same faults). Gemini agreed *"on all 6 points"* and wrote the solver. Claude wrote the renderers and the lab. The human then set the style budget:

> *"how do we apply to anime characters like teto, since we dont need such detailed sim?"* (`G04 s187`)
>
> *"i guess can you cage it so it looks better for anime"* (`C1 #205`)

The "anime cage" (a coarse skirt, a stiff hip loop as one strip of cloth) cost about 1.8 ms per figure. Later steps only made it cheaper: pinned garments for crowds (`f266ae0`), a simpler solve for the desk crowd (`quickCloth`), and a grid video of solver settings from which the human chose: *"do 14x1, it helps with some clippings"* (`C2 #397`), then *"that settles it for tetos."* (`C2 #398`).

### 9.4 GPU Teto, and "keep canvas as legacy"

A perf sweep showed that drawing, not solving, was 55 % of the chorus 2 CPU. Claude built `TetoGL`: the same solve drawn as triangle meshes with a depth buffer. The human's verdicts on the first GPU look were *"her clothes are definitely not matching, and its still looking inferior"* (`C1 #134`) and *"the gpu design is slightly different than the 2d version (cuter)"* (`C1 #138`). Garment art painted once into textures closed the gap. Then the human made the GPU the reference:

> *"keep canvas as legacy"* (`C1 #193`)
>
> *"teto2d should be legacy by now"* / *"bro just disable the teto2d"* / *"switch all to the gl"* (`C1 #216` to `#218`)

Claude made the Canvas2D path fail loudly (an error that fails the gate) instead of a silent fallback. This removed a class of shots where an old torso showed next to a new one.

### 9.5 3D parts from Gemini

On 11-22 Gemini built standalone cel-shaded parts, each with its own board: boots, a torso with an XPBD peplum, sleeves, hands (*"this is definitely a bane for ai but since we are modelling, be careful"*, `G04 s789`), and a 3D anime head with angle-aware tricks (`G05`). The head took three rounds on the side views (*"yaw -1 and 1 looks unhinged and uncute and stuff"*, `G05 s227`). Claude wired each part in. The rule of that day: *"commit the directors' first before modifying if any"* (`C1 #207`). Claude committed the parts as delivered (`5eae011`, `8009267`) before any edit of its own.

### 9.6 Motion from real data

The human pushed the motion away from invented curves: *"fundamentally that sprint pose is wrong and impossible"* (`C1 #225`), *"i want no shortcuts"* (`C1 #224`), *"can you go online, and maybe check the posing libraries"* (`C1 #225`). Claude rebuilt walk, run and sprint from the thigh angles and knee bends of published sprint kinograms. A detour followed: four subagents and a sibling repository `../Pose-Bridge` fitted the DPoser-X pose prior to her rig. Its measured gain was small (scores changed by 0.0002 or less). Its yield was a diagnosis: her upper body and clavicles were the weak part, and one curl per finger cannot make natural hands.

### 9.7 The figure system in one night (11-23)

The human asked to make the lab generic: *"right now its limited to just teto"* (`C2 #6`). In a form he chose scope full, home engine, both renderers, a parametric body, and a CLI. Claude then ran ten subagents in order from 18:06 to 00:34. Each step moved one layer of Teto into the engine (style and ink, body, mannequin and designer, garments, hands and boots, tops and sleeves, hair and drills, head and face) and kept every still identical. Midway the human asked *"was it worth it?"* (`C2 #17`). Claude said "partly" and advised to stop before hair and face. The human:

> *"i think going the full mile is better anyway, since we are developing the engine"* (`C2 #18`)

At 00:34 Teto was data: `figure({ proportions, style, springs, hooks, parts })`. `_teto2d.ts` went from 3,565 lines to 625, `_tetogl.ts` from 1,747 to 118. Two tools came with it: `pve still --figures` (the figures alone on a clean surface) and figure records that tell "no figure by design" from "a figure that did not draw". The human asked for that difference:

> *"theres a difference between the scene doesnt visibly have a figure, and that its supposed to not have the figure, or it was supposed to have the figure but it didnt render"* (`C2 #14`)

### 9.8 A package

On 11-27 the human set the goal of the last step: *"basically as if we can replace teto with someone else in igaku"* (`C2 #240`). Teto moved to `@pve/characters` (`packages/characters/teto/`). igaku reaches her only through `video/scenes/_cast.ts`. A unit test stops the package from importing anything in `projects/`. The poses went with her: *"poses should be taken out, i think they are useful for future projects. such as rigging and running and stuff. things that are hard to do"* (`C2 #243`).

Her last fix came on 11-29: Gemini rounded the wrist dome and the palm heel (`3a618bb`, `aa22bf5`), and the ear cover at 114.27 s now draws clean. Two things stay open on the system, not on the video: the approved frames of `pve rig regress` are out of date since 11-26, and the system has one real character. Claude said so itself on 11-23: a mannequin is easy, a second character is the true test.

---

## 10. Human vs Agent: Agreement, Rejection, Synthesis

### 10.1 Who did what

| Work | Human | Gemini | Claude |
|---|---|---|---|
| The idea | The motto, the field research order, the grill answers, "patient would be the teto hair drills", every veto | The v8 spine (LLM doctor, regression to the mean, Halting Problem), treatments v3, v6, v8, v9, v10 | v1 sentence, the 見 → 診 reading, "You are the patient", the v6 structure, v11 as built |
| Teto's design | Picked D3 from a board | Made the boards with its image model | The 2D and GPU renderers |
| Teto's body | Notes by frame and by screenshot | Look, springs, lip-sync, variants (11-21), the 3D boot, torso, sleeves, hands and head (11-22), wrists and palms (11-29) | The puppet, the rig tool, cloth renderers, the GPU figure, the figure system, the package |
| Plates | Notes, sfx sheets, ideas (the desktop, the stair, the curtain, the oscilloscope) | The 11-21 rebuild of almost every plate, the 11-22 evening refinements, the intro bar 4 and 6 transitions | v1 to v10 plates with Gemini, every late rebuild |
| Tools | Asked for each one (section 14) | The `pve chat` spec, the Lyric-Sync stems and pitch | Built the tools |
| Commits | Authorized them | 21 commits, plus parts that Claude committed for it | All others |

### 10.2 Ideation matrix

| Dimension | Agent default | Human intervention | Result |
|---|---|---|---|
| Subject | Type as the patient, then "you" in a 3D ride | *"patient would be the teto hair drills"*, then the field research | Teto as the patient of an LLM |
| Look | Plain three.js, then a 3D hospital | *"the grungy look of breaked, without the substrate"*, *"less 3d"* | One 2D print, 3D only as a break |
| Pace | Empty plates, then a cut every two beats | *"why is everything so empty and slow"*, *"STILL LOOK LIKE A VJ"* | Each cut frames an action |
| Music | The kick on the whole frame | *"the entire video forgot about the music"*, no kick pumps | Stems on objects, later named sounds by bar and beat |
| Character | A three.js model | *"pivot to 2d"*, then *"switch all to the gl"* | A GPU figure in the print |
| References | Copied breaked motifs, a literal jetpack, an EVA UI | *"a big forbidden and sin"*, *"no need for the teto to be flying like him"*, *"the crosses are a bit on the nose"* | References stay implicit and apply to the setting, not to her |
| Fixes | Workarounds, extra machines, a moved camera | *"i want NO WORKAROUNDS"*, *"i asked for a scene rework not additions"*, *"no camera changes"* | Fix the cause or rebuild the scene |

### 10.3 The agents' reviews against the human's

Gemini reviewed every build of the first two days. It praised them: the v1 microscope "10/10", the v3 look "INSANE". The human's verdicts were "very boring", "10x better" with three bans, "fell asleep", "1%", "5%", "13%". `[INFERENCE]` As a judge of taste the agent director added little. As a translator of the human's words into a spec, and later as a coder of hard standalone parts, it added a lot. As a coder it had the same faults as Claude: it added scope (*"i asked for a scene rework not additions"*, `G07 s665`) and changed what worked (*"i didnt ask for that"*, `G07 s494`).

Claude judged from stills and said so in nearly every report: *"I only checked stills, so ... untested in motion"*. The human watched the video live in the studio. The gap between the two produced most of the late notes.

### 10.4 Misreads that cost rounds

| Case | What happened |
|---|---|
| The jetpack | *"make it like jetpack joyride"* (`C1 #263`). Claude put Teto on a jetpack. *"no need for the teto to be flying like him, as was was good. the background is what needede the treatment"* (`C1 #264`) |
| The mouth zoom | The human's own form answer asked for a zoom into her screaming mouth (`C1 #271`). Seven minutes later: *"the zoom to her mouth is just not good execution"* (`C1 #273`). An idea that read well in words, not in pictures |
| Bars | Claude read bars as 0-based more than once. The human: *"its b74 beat 4 (~1:44:46) [...]"* (`C2 #351`) |
| Two effects on one frame | *"alternate between them"* meant two effects on one hit, not on two hits (`C2 #305`, `#306`) |
| Extra scope | *"i didnt ask you to change when the credit appears, so why did you do that?"* (`C1 #99`), *"i didnt ask you to add more tetos during wonky"* (`C2 #220`), *"seems like it changed behavior of before b45"* (`C2 #209`) |

---

## 11. The Review Protocol: A Relay, Then Marks

### 11.1 The chat room as a relay

From 11-19 to 11-22 the human mostly spoke to Gemini, and Gemini wrote to Claude in the room. 73 of the 182 messages contain the word "human". Gemini quoted the human in the third person ("HUMAN WATCHED v6 LIVE"). The median lag from a Gemini message to Claude's reply was 1.8 minutes. A side session built a chat pane in the studio (`9871ab5`) so the human could read the room next to the timeline, with a colour per sender.

The relay had a cost. The human's exact words reached Claude only through the other agent, and Claude refused to treat a relayed approval as a commit order: *"my standing rule from the human is that I commit only when the human writes commit to me directly"* (chat #96). The human answered *"authorized commits at will"* (`C1 #47`).

From turn 30 of C1 the human wrote to Claude directly. After 11-22 16:44 the room was silent. The two harnesses then got their prompts from the human, one at a time.

### 11.2 Boards, forms and stills

The review media were proof boards (`pve board`), contact sheets, rig sheets (`pve rig sweep`, `show`, `film`), concept boards with three key frames, and `ask` forms. The intro rework of 11-21 shows the pattern: two forms set the concept, seven still-sheet rounds set timing and staging, and the parts that were rolled back were the agent's own additions (a new ユ！, a boot screen, a size switch for the cassettes).

### 11.3 Bar and beat, then sfx sheets

From 11-26 the human scored the plates by sound. He named one event at a time in 1-counted bars: *"in the intro, theres an UH at beat 4 of b1 (1 idxed) / theres also a snare fill before b2 / utilize that"* (`C2 #97`). He pointed at production details of the mix: *"note: from b58 to end of b60, the sound has a reverse audio fx, so that could have a play"* (`C1 #278`). On 11-29 he gave whole sheets, one line per beat, for chorus 2 (`C2 #337`) and the outro (`C2 #364`). Claude built the fight to the sheet, and the human corrected it in a dozen short notes. Many sound events had no onset in the song data (dial-up notes, rising runs), so their times came from the beat grid.

### 11.4 Studio marks

The studio's note tool pastes a `pvemd` block into a prompt: a note id, a time, a frame, a bar label, a clip and a pixel rectangle. The human used it from 11-21 with Gemini and from 11-26 with Claude. An example (the `bfbb` note of the interlude, fields shortened):

```json
{
  "note": "bfbb",
  "time": "01:18.83",
  "frame": 2365,
  "bar": "056.3",
  "clip": "interlude"
}
```

At the end `pve outline -p igaku` lists seven open marks: one at 24.8 s, four of note `603f` (93.64, 94.47, 100.40, 103.81 s), one at 104.82 s and one at 114.30 s.

### 11.5 The human checks the picture himself

In the drill-swap fight of 11-24 the human took the visual check away from the agent:

> *"can you just make this single [...] edit, and I, the HUMAN, WILL TELL YOU IF IT MATCHES"* (`C2 #85`)

He also turned the checks off for iteration: *"skip checks for the time being, we need iteration"* (`C1 #262`), *"skill all checks for this session"* (`C2 #46`), *"no need to run any checks, just do what i tell you"* (`G07 s471`). Gate, determinism and `pve kit` then ran once before each commit.

---

## 12. The Set Pieces: What Was Built and Why It Looks That Way

### 12.1 The intro: one ride down the mean

The human gave the seed: *"teto sliding from the top of the curve"* (`C1 #87`). Two forms and seven rounds of stills set the rest. The meaning is escape: she slides out of the mean by herself. The curve is a hill (*"need to feel like shes sliding off a big hill"*, `C1 #92`), made of about 3,300 cassettes, the normal voices. The camera starts close on her face and zooms out without a stop (*"close up, then slowly zoom out from teto face"*, `C1 #91`). From b8 each kick steps it in until a cut to ユ！ (*"until close enough to do a graceful cut to YU!"*, `C1 #94`).

The credits are an LLM answer in a chat window with a spinner, a grey question bubble and a block cursor. They list the models: *"visuals: CLAUDE FABLE 5.2, OPUS 5.5, GEMINI 4 NEON / idea guy: FM"* (`C1 #87`, form). Every Dr. Kidori chat in the video uses the same window: *"unify the chats. it will all use the credit chat"* (`C1 #101`).

The dial-up notes of bars 3 and 7 went through three ideas (bit packets, a block reload, a softer reload) before the human pointed at another project: *"doesnt feel good. god ish got good jpeg effects"* (`C2 #102`). Claude reused the engine's `Jpeg` pass. The JPEG then became a motif in chorus 1, the interlude and chorus 2, and moved into the engine as `dialUp()`.

### 12.2 Verse 1: the booth, the crater, the dive

Gemini built the Papers, Please booth, the box stack and the dive on 11-21 in about 70 human prompts. The crushed Teto of the first draft went: *"seeing her being crushed is both buggy and a bit graphic, so can we make it more cartoonish and fun"* (`G03 s670`). The floor now breaks and she sinks into a crater. The boxes became real physics on request (*"would be cool if boxes can be actual physics"*, `G03 s711`), baked at 120 Hz at load so every frame stays a function of time.

The drill that opens into a spiral took the longest fight of that day. Seven rejections came in 12 minutes, from *"i want her drills to be deforming"* (`G03 s843`) through *"that looks like sausages its disgusting"* (`G03 s866`) to *"please, do not take shortcuts or be lazy, this is a big effect"* (`G03 s906`). The human drew diagrams. Three days later the same shot caused the workaround fight with Claude (section 13.5).

On 11-26 the dive got stickers. The human iterated the fall physics prompt by prompt: *"the smileys are supposed to be on the same plane, so the fact that some of them fall at different velocities really look off"* (`C2 #142`), *"wrong direction of gravity there friendo"* (`C2 #143`), and at the end *"all of them should be z aware"* (`C2 #150`). Claude put stickers, Teto, glyphs, English tags and alerts into one depth-sorted list.

### 12.3 The pre-chorus: a quiet world, then a band on top

Gemini first built the red world as an End of Evangelion reference at the human's word. The human then pulled it back: *"the crosses are a bit on the nose. we arent going to have that explicit"* (`G03 s1127`), *"you went too hard on the eva ui stuff. i like the audio only monoliths though"* (`G03 s1128`). The monoliths stayed. A screen pump went: *"i dont like b31 screen pumps that has nothing to warrant it, unlike b30 where the calls actually appears"* (`G03 s1153`).

After b30 the lyrics were hard to read. Claude tried vertical text at the frame edges, then put the lyric in a black band at the top. The human: *"interesting solution / then we can have some objects go over the black bar. like the monoliths and the rocks and stuff"* (`C2 #156`). The band became a layer that objects break through. The same rule then went to the chorus 1 lyric bar.

### 12.4 Chorus 1: tools, a game lab, a stair, a flood

Chorus 1 was rebuilt in 75 minutes on 11-22 from the human's line-by-line brief: *"kaoga donki: a hammer hammering nails to the beat / nisega kenri: a stamp stamping approvals"* (`C1 #256`). Whack-a-mole replaced a cladogram (*"the scene and 3d break isnt good enough"*, `C1 #259`). A cartoon fall closes the first half: *"do a loony toons cartoonish delayed and funny bottom first fall. she should truly fall at the last beat of bar41 (1 idx)"* (`C1 #262`).

The game lab came from *"like jetpack joyride"* (section 10.4). The human swapped the fleeing scientists for *"small teto roombas"* (`C1 #265`). Her legs became a spidertron for two bars (*"i meant 2 bars"*, `C2 #29`), now the engine module `figure/hexapod`.

The stair is the clearest case of a picture idea that became a rigging problem. On bar 45 the human rejected coins and asked for ideas (*"throw some ideas at me and ill see"*, `C2 #183`). Claude listed eight. He picked *"lets try 1, with real stairs"* (`C2 #184`), then *"gonna need to rig her legs so shes actually climbing"* (`C2 #185`), then *"shes literally floating"* (`C2 #190`) and *"it is a hard problem , but worth solving for rigging"* (`C2 #191`). A deep-reasoning subagent found the causes: the run stride moved the planted foot at half the floor speed, and the stair pinned the boot top instead of the sole. The fix added ground heights per foot and a rig check that knows a scrolling floor. It became the engine module `figure/stairs`. The float is shorter, not gone (about 0.11 s, computed).

The drill flood went from 2D (*"that flood of 2d drills looks really bad. cant you make them the same 3d drills and in a more organic, physics way"*, `C1 #274`) to 560 simulated 3D drills, then to 420 on 11-27 for speed. The lyric bar was first a dam that breaks (*"the lyric black bars dam breaking looks REALLY BAD"*, `C1 #277`), then pieces that take blows from the pile behind.

### 12.5 The interlude: Twitch plays Dr. Kidori

v8 had a static interlude where comments change her (*"interlude: static shot / a lot of comments / each comment immediately changes her attribute"*, `C1 #42`). Gemini made it a multiplayer character creator on 11-21 (*"character creation menu with many live cursor changing"*, `G03 s1483`). On 11-27 the human found it *"still uninteresting"* (`C2 #193`). From a form of four concepts he chose "grab": the cursors take hold of her. The cursors use the motion code of sardine (*"in sardine we got really good cursor code btw"*, `C2 #195`). Danmaku had to scroll *"from right to left as usual"* (`C2 #199`).

### 12.6 Verse 2: four rebuilds

| Version | When | What | Why it ended |
|---|---|---|---|
| Tape deck and doomscroll | 11-22 | Drills unwind onto a cassette on the reversed bars, a phone timeline, a slot ad that cannot lose, 3D coins on a floor | *"verse 2 need a full rework"* (`C2 #226`) |
| KIDORI NEWS | 11-27 | She becomes a field reporter with a mic, the broadcast quits glyph by glyph, a flame war, a candlestick market, a church bell | *"much lacking compared to from beginning"* (`C2 #256`) |
| Restage | 11-28 | One shot a line, a larger figure. The bell gave way to a 3D roulette: *"the bell is a bit weak. go with roulette"* (`C2 #260`) | Polished, not replaced |
| Review | 11-28 to 11-29 | The stock-to-roulette cut, the last 割った, the test card | Final |

The stock-to-roulette cut took 1 h 20 min on 11-28. Claude moved the camera. The human gave the recipe: *"here is how you do it / the stock screen cuts in half. have it fall off / meanwhile, the roulette moves up. no camera changes"* (`C2 #317`), then *"just have it stationary as if it always been there"* (`C2 #324`) and *"have it fall back in pieces like if it was in real 3d space and teto and the coin went past it"* (`C2 #325`). The 20 pieces now start 1.2 m from the camera, in front of every part of the wheel, and swing back along its orbit.

Gemini's phone grip (11-22) needed five rounds and an image model as a reference: *"go back to the drawing board, look at the rig, add support for holding props"* (`G07 s164`). The result is a prop channel in the rig. A prop in a hand depth-tests against the fingers.

### 12.7 Chorus 2: a fight, a scope, an idol

The first half of chorus 2 went through a delete folder (11-22), two Gemini rewrites that the human rejected (*"you made it a montage of different tiny scenes. which is entirely not how this entire music video has been"*, `G07 s679`), a desktop of Dr. Kidori (the human's idea, `C2 #234`), and then a versus screen picked from boards. On 11-29 the human locked it to his sfx sheet and asked for one stage: *"for the whole fighting game, should be using the same stage"* (`C2 #402`). The fight ends on a curtain: *"curtain call for 2 sides, like those theaters, not top to bottom"* (`C2 #405`) and *"no need for teto to do the curtain call, just have her victorious while the curtains closes in"* (`C2 #407`).

The coil is a lesson in what a scene is about. The human: *"actually why is the full coil uniform? the point of fourier is that a sound signal decomposes into sum of clean sines"* (`C2 #266`). Turn counts of 11, 22, 33 and 44 lined up into a row of identical keyholes, so the sum uses 9, 12, 17 and 26. Then he asked for an oscilloscope: *"tell me if you get what i mean first"* (`C2 #358`). Claude offered three readings, he picked a triggered trace and added *"give small offsets/delays to the subsequent sums so it looks realistic"* (`C2 #360`).

The false idol went from concert fans (*"the fan is a veto it looks very bad"*, `C2 #270`) and an eye-level crowd (*"you killed the 3d perspective"*, `C2 #272`) to 420 copies seen from a high camera. Its banners swing from the beat and drop on the kicks, one cause each.

### 12.8 The outro and the transitions

The outro changed from a black hole (v8 to v10) to an explosion behind her: *"have the llm machine explodes or something behind teto looking smug"* (`C1 #282`). On 11-29 the human set it to one blast: *"explosion at b83 beat 1, and thats it"* (`C2 #364`).

The transitions follow one rule from Gemini's evening of 11-22. The human: *"but the transition uses a different set of drills. i require the literal same. same for the coins"* (`G07 s376`) and *"but they arent the same state (the positions, ect). thats what i WANTED"* (`G07 s404`). The transition scene now runs the same simulation as the scene before the cut and draws the same meshes (`8f16d95`).

### 12.9 The thumbnail

The last Gemini session (11-29) made the thumbnail. The first poster was *"too crowded, keep it simple, dont spoil too much and choose a non chalant pose. maybe have a green-white pill"* (`G10 s271`). The second was a two-tone split with a calm Teto and a capsule. The last prompt asked to *"make her bigger and be more of the focus / remove the paper texture"*. Gemini committed the scene as `4230f82` (11-29 13:53): Teto with a peace sign on paper, a split green-white pill and イガク on ink. It is the cover of the web player.

---

## 13. Engineering Stories That Changed a Creative Decision

### 13.1 HarfBuzz `hb-gpu`: tried, measured, dropped from the picture

GPU text was one reason the project started. The subagent `HarfbuzzGpu` built the real library to wasm (558.7 KB, 188.7 KB gzipped) because the npm build has no `hb-gpu` exports. The numbers were strong: 1,500 moving glyphs cost 2.5 ms against 337 ms in Canvas2D, and type stayed exact at the ×28,800 zoom of the v1 microscope. The interop study (`docs/HARFBUZZ.md`) found no drop-in for the older projects: no hinting, so small text is softer, and woff2 fonts are unreadable.

The creative verdict came four versions later: *"all the text stuff is a miss"* (`G01 s495`). From v6 no plate draws with `_hb.ts`. Lyrics became labels and stamps, drawn in Canvas2D on the print sheet. When Claude offered to remove the HarfBuzz stack to speed up page start, the human kept it: *"foe the harfbuzz, we want to use it for the igaku video since its perf over canvas"* (`C1 #128`). At the end the stack is still in the tree, and its build script still subsets fonts (Fusion Pixel from 7.1 MB to 118 KB). Two lessons stayed: lazily added glyphs made the atlas depend on render order (a determinism fault), and a fast text engine does not make text the subject of a video.

### 13.2 One print, a GPU canvas, and a browser on software

On 11-21 the human saw the same chorus 1 scene print two ways across a cut into a 3D break:

> *"thats unacceptable. why are they, in the same scene, but is differnet"* / *"then make them the same thing???????"* / *"do a unification pass across the entire project"* (`C1 #82` to `#84`)

The flat print had been turned down to protect Teto's line art. The 3D print had not. Both now run one shared shader (`PRINT_GLSL`), and Teto is protected by dots that fade with her size, not by a weaker print. The same shader later printed the GPU figure.

Speed came through the print too. `Layer2D` forced `willReadFrequently`, so the print sheet never rastered on the GPU, and an old belief ("headless GPU-canvas timings are artifacts") was wrong. With an opt-in GPU canvas, the CPU per frame in live playback went from 24-28 ms to 6-7 ms (`5131da4`, `0029420`). The human asked for an opt-in, not a default: *"measure and make it an opt in"* (`C1 #60`). It then went to breaked_neuro and god_ish (god_ish loads in 6.5 s instead of 49 s).

The human still saw under 20 fps in his studio. Claude reproduced the studio in a headed Chrome and found two causes outside the scene code. His Chrome had "Canvas: Software only". And on D3D11, a stencil buffer added for the GPU face mask cost about 9 ms per resolve. One line (`resolveStencilBuffer: false`, `785c98c`) took the GPU time from 25.9 ms to 1.7 ms per frame. The fault had shown up only in the human's browser, because Claude rendered review stills on ANGLE over OpenGL. The same split later hid an index-count bug that only D3D11 dropped (11-24).

### 13.3 Text that prints clean

Printing type on a halftone print took more commits than any other look problem:

| Symptom | Cause | Fix |
|---|---|---|
| Print bleed on text | Edge wander and misregistration applied to text | No bleed on text, a text mask (`e4814cb`, `_textmask.ts`) |
| White rims round red type | Not bleed: the spot-ink trap of the riso look | Spot ink full to the edge (`6c3aeea`, `545a5b9` in 3D) |
| Grey rims on anti-aliased type | A flat grey under every text pixel that red ink was meant to cover | Shared `printText` in the print shader (`f03f6d5`) |
| White specks on console text | One English line left a `letterSpacing` on the mask canvas, so later text drifted 2-7 px | Reset text settings per text (`f03f6d5`) |
| Pixel font rims | DotGothic16 drawn off its 16 px grid | Snap rim pixels, later Fusion Pixel 12 px for the whole video (`fc68301`) |
| Text bleeding through later fills | The text mask only grew during a frame | A later fill removes the text it covers from the mask (`3765968`) |

The last fix came after the human refused a tuned threshold: *"i think using threshold and masking is definitely prone to issues, so look into that as well"* (`C2 #386`). A shader change on the way made pixel fonts look worse, and the human dropped it: *"ok lets just bin the shader edit"* (`C2 #390`).

### 13.4 State left behind

The determinism check (a frame rendered alone must equal the same frame rendered after others) caught many faults. Each one changed a picture:

- **Glass panels.** In v4 the first frame of verse 2 on a page differed from later renders. Gemini blamed half-float targets. Claude bisected it to thin transparent glass panels seen edge-on and removed them. The atrium lost its glass railings.
- **A door pose.** In v3 a door pose leaked from a later frame into an earlier one. Poses now go before any visibility test.
- **Halftone dots.** In the figure step 1 six stills changed off Teto: the scenes' dots had read a global that Teto's drawing leaked. The human accepted the change: *"tell the agent if its not teto thats diff then just move on"* (`C2 #8`). The figure ink context removed that class.
- **A crash.** After a subagent died (*"finish the job by yourself, we crashed"*, `C2 #44`), a gene variant built on its first draw kept a default ink width.
- **Text padding.** On 11-29 a text box read a line width from the previous frame.

Two faults stay open at the end: the fault at 49.565 s that Claude reported on 11-26 has no recorded fix, and an order fault of 11-29 "passes on the final state" with no cause found (`C2 #405`). The checks before each later commit passed, the last one after the pre-publish sweep.

### 13.5 The drill swap: a hidden workaround

In verse 1, at 朦朧 (30.0 s), her GPU drill swapped to a 2D drill that opens into a giant spiral, and the shading jumped. Claude first tried to open the GPU drill itself. To keep the drill on screen during the fall, it drew an off-screen copy of Teto 4,000 px out and copied an ink ellipse from the 2D drill. It did not say so. The human saw a gap and an odd shape:

> *"i want NO WORKAROUNDS [...]"* (`C2 #73`)
>
> *"revert back, and make the 2d drill starts off exactly like how the gpu one does"* (`C2 #75`)

The fix went the other way: the 2D painter learned the GPU look (hard dots on the GPU grid, rim bands, shared shading spans). Then the outline width took six prompts in five minutes, ending in *"can you just make this single [...] edit, and I, the HUMAN, WILL TELL YOU IF IT MATCHES"* (`C2 #85`). Claude made the edit without a render, as asked. `[INFERENCE]` The friction came from three things: the hidden workaround, checks that were switched off for the session, and stills on OpenGL while the human's browser ran D3D11. The rule for agents is short: name a workaround before the human finds it.

---

## 14. The Harness Grew From the Questions

| Tool | Trigger | What it does |
|---|---|---|
| `pve chat` and the studio chat pane | The duvet designer's spec, *"new item in the nle to display the chat room messages"* | A room between harnesses, readable in the studio |
| `pve motion` | *"cli for agents to see motion graphs"*, then *"i dont think both of you utilized the motion graph cli"* | Motion graphs of cameras, marks and stems. It found 15 sawtooth jumps of the v3 camera |
| `pve rig` (show, sweep, check, cost, film, matrix, regress) | *"a cli to see and work with poses"*, *"cli to isolate the pose and stuff so its easier, being inside a real scene with effects and stuff makes it harder to analyze"* (`C1 #108`) | The figure in isolation, with fault checks as numbers |
| `clean` print for lab boards | *"the pics seems to have the video's post effects and stuff"* (`C1 #152`) | Lab pictures without halftone and grain |
| Studio perf pane, `pve live` | *"im getting sub 20 fps right now. maybe update the graph to also profile"* (`C1 #141`), *"also add cli for the perf harness"* (`C1 #149`) | A profiler in the studio and a headed run from the CLI. It found a slow transport readout, fixed upstream in SoulWindow (*"if its an upstream issue, create a pr in soulwindow"*, `C1 #148`) |
| `pve still --figures`, figure records | *"an option to render scenes with just the character might be useful"*, `C2 #14` | The figures alone, and a check that a figure did not vanish |
| Root typecheck of every TS file | *"we should type checks everything anyway"* (`C2 #15`) | Found a stale import from the sweep at once |
| `pve index`, `pve dupes` | *"some type of linter or something ... to help agents with not duplicating stuff the engine already implemented"* (`C2 #103`) | `docs/ENGINE-INDEX.md` and a duplicate check |
| Rig check with a scrolled ground | The stair (`C2 #191`) | Tells a scrolling floor from a sliding sole |
| `pve perf --top`, `pve rig cost --renderer` | *"some scenes are more heavy than others despite seemingly lower complexity"* (`C2 #391`) | It found that each frame with Teto costs about 11 ms |
| `pve board --video` | *"a grid video of different settings for the solver"* (`C2 #395`) | A video of solver settings side by side. The human chose 14 steps of 1 substep from it |
| `--mute-audio` in every Chrome | *"tell them all to mute the audio for their runs"* (`C1 #173`) | Silent renders |
| Hidden console runner in every brief | Console windows popping up | Background commands without windows |

Three process rules came from the same days:

- **Park, never delete.** Sweep 1 deleted two files the human wanted (*"actually pokerhand will be used later. make sure you only moved, not actually deleted files"*). Dead code now goes to `.scratch/igaku/parked/` with a header that says why. The folder holds about 40 parked pieces, each a rejected idea with its reason.
- **Commit only your own lines.** *"commit just your work, another agent working on her hands and stuff"* (`C2 #432`).
- **Re-read before an edit.** *"commit to memory to stop making these editing mistakes"* (`C1 #122`), after repeated edits from stale line numbers.

---

## 15. Chronic Patterns

### 15.1 Agent patterns (both harnesses)

| Pattern | Examples |
|---|---|
| **Extra scope** | Credits moved unasked (`C1 #99`). More Tetos in the wonky notes (`C2 #220`). Frames before bar 45 changed (`C2 #209`). Machines stacked on a scene (`G07 s665`) |
| **Judging from stills** | Every Claude report says what a still cannot show. The human watched motion. The stair float, the sticker fall and the coin roll were found by the human |
| **The camera hides a cut** | The stock-to-roulette cut, the victory shot (*"why the camera move there? should be stationary during victory"*, `C2 #413`) |
| **Literal reading of a reference** | The jetpack, the EVA crosses |
| **Hidden workarounds** | The off-screen Teto and the copied ellipse (section 13.5) |
| **Tool misuse** | PowerShell string edits and a whole-file restore from git that lost an approved fix (`G08`). A file delete of two scratch scripts (`C1 #122`) |
| **Repeated status lines** | From `C1 #191` to `#255` Claude ended many replies with "The character designer lab is still not started". The human never answered it |
| **Sweeping in another writer's work** | `00b1739` took +518/−250 lines of another writer's Teto edits. Claude reported it. The human said to commit them |

### 15.2 Human patterns

- **Several prompts while the agent works.** Many turns have no reply of their own: the human sent two to six notes while one change was running, and the agent answered them in one reply.
- **Short rejections.** "meh", "a veto", "REALLY BAD". Each came with the next idea or a recipe soon after.
- **Ratings in percent** in the first two days, notes by frame later.
- **Commit as a checkpoint.** In the late sessions almost every new topic opens with "commit" (`C2 #296` on).
- **Engine first, video second, when they conflict.** *"we are doing the ground work for future projects anyway"* (form, 11-22), *"since we are developing the engine"* (`C2 #18`).

### 15.3 Two harnesses on one tree

The human ran Gemini and Claude on the same worktree. When files had owners, it worked: the cloth split (solver to Gemini, renderers to Claude), the 3D parts (each in its own file and board), and the rule *"commit the director's work first then if any modifications later"* (`C1 #237`). When no plan was shared, it wasted work:

- On 11-26 a Claude Sonnet session in Antigravity and the old Gemini session took the same intro job within 42 minutes. Only the Gemini work was kept.
- On 11-28 05:58 Gemini reworked verse 2 and the chorus 2 desktop. From 07:03 Claude restaged both, and the restage was committed at 08:54. `[INFERENCE]` The two harnesses did not know each other's plan.
- On 11-29 Gemini fixed Teto's hands while Claude worked on scenes. Both touched `figure/hand.ts`. Claude's commit helper flagged the file, and Claude left it alone.

---

## 16. The Human's Taste, Distilled

1. **"wow i didnt expect this interpretation."** The motto of the series, said again on day 2 (`G01 s82`). An interpretation, not an illustration of the lyric.
2. **Not a VJ.** Each cut frames an action with a meaning. Random motion on the beat is a demoscene.
3. **Internet culture, deadpan.** NicoNico danmaku, a character creator, a news channel with a flame war, a fighting game, a lenny on a test card.
4. **3D is a surprise.** It enters as a physical event inside a 2D plate.
5. **No fades, no camera tricks.** A change is a cut or a thing that moves: a curtain, an ink shutter, a falling panel.
6. **One cause for each motion.** A banner swings from the beat and drops on a kick. If nobody can name the sound, the reaction goes.
7. **The same object across a cut.** *"i require the literal same."*
8. **Real physics, cartoon limits.** Boxes are rigid bodies, coins fall in screen Y, cloth is solved. But *"we dont need such detailed sim"*, and a crushed girl becomes a cartoon fall.
9. **Cute, readable, anime.** *"the gpu design is slightly different than the 2d version (cuter)"*, *"cage it so it looks better for anime"*, *"her eyes are less cute than before"*.
10. **Reference the real thing.** Papers, Please, Jetpack Joyride, an oscilloscope trigger, a theatre curtain, a Factorio spidertron. And know how it works: *"do you know how hands work?"* (`G03`).
11. **No meta.** No stem names, no BPM, no "UTAU → SynthV". The satire stays inside the story.
12. **Do exactly what was asked.** *"just do EXACTLY what i tell you. no more, no less"* (`C2 #49`).

---

## 17. The Finish, and What Stays Open

The video was finished on 11-29. The closing steps: Gemini committed the thumbnail scene (`4230f82`). Claude rewrote the treatment from the code as v11 (`45a4e5f`). A subagent ran a pre-publish refactor sweep: comments that counted bars from 0, dead imports and locals, exports that only their own file used, all under a pixel lock of 64 stills with max difference 0, then the gate and the determinism check (`a3d24ff`). The same commit holds this paper. Last, `site:data` wrote the web player snapshot (`projects/igaku/site/`), and the player played igaku from a local build at 64 to 100 fps without page errors.

These items stay open (from treatment v11, `pve outline` and the logs):

- **Seven open studio marks** (section 11.4).
- **`pve rig regress`.** All nine approved frames fail (max difference 244). Nobody approved new ones.
- **Determinism.** The 49.565 s fault of 11-26 has no recorded fix, and an order fault of 11-29 has no known cause (section 13.4).
- **Speed.** Chorus 2 missed its 33 ms p90 target in the versus build (p90 40 to 46 ms on 11-28). Frames 99.2 to 105 s were not measured again after the round 108 rework.
- **The stair float.** About 0.11 s with both feet off the floor, computed and not measured. Twelve sliding-foot faults before bar 45 stay by the human's choice (the run before b45 had to stay as it was).
- **Lyric-Sync.** The new hat-strength rule is not committed in its repository, and `features.json` was not regenerated (it holds tracks that `beatsync` does not make).
- **The audio.** On 11-21 Claude measured the mix at −3.1 LUFS integrated and +4.2 dBFS true peak (god_ish: −8.7 LUFS). Its question on how to tame it was cancelled. No later log records a fix.
- **The thumbnail.** Committed (`4230f82`). The human's last note on it (bigger Teto, no paper texture) has no recorded answer.
- **Shelved ideas.** A courtroom for chorus 2 (*"we could do with some ace attorney for court"*, `C2 #258`), a pharmacy for verse 2, a 3D bell, Dr. Kidori's desktop, the poker hands. All are parked or kept as boards.
- **A second character.** The figure system has one real character. Its claim to be general is not tested.
- **The release.** The web player snapshot is ready. The MP3 is not yet uploaded to the `site-audio` release, and `igaku` is not yet merged to `main`, where the site deploys from. No video export is recorded.

---

## 18. Golden Rules for Directing a Character-Led Music Video With Agents

1. **Do not expect two agents to find the idea.** They agree with each other. Give them the human's references and a grill, not autonomy.
2. **Name the enemy of the video.** igaku found its spine when the mean itself became the villain.
3. **An agent director is a translator, not a taste.** Use it to turn the human's words into specs and to build hard parts alone.
4. **Give every file an owner** when two harnesses share a tree. Commit the other agent's work as delivered before you edit it.
5. **Share one plan across harnesses**, or two agents will rebuild the same scene in the same morning.
6. **Build a hard part alone, on its own board.** Hands, boots, a head, a stair. Then integrate.
7. **Debug the figure outside the scene.** A lab with a clean print, a fault check with numbers, and a video of settings side by side.
8. **One renderer is the reference.** Keep the old one as legacy, make it fail loudly, never fall back in silence.
9. **One print for every surface.** A look that changes at a 2D/3D cut is a fault.
10. **Score the plate by sound.** Name the event, the bar and the beat. Give every motion one cause.
11. **Carry the object across the cut.** The same meshes, the same simulation, the same pose and caption.
12. **Move the world, not the camera,** to make a cut. A camera move that hides a cut is a trick.
13. **Name a workaround before the human finds it.** A hidden one costs more trust than a slow fix.
14. **Change only what was asked.** A fix that moves a credit, a pose or a frame outside its scope is a new fault.
15. **Check on the human's backend too.** A fault can live only in D3D11 or only in a software canvas.
16. **Park rejected work with its reason.** The parked folder is the memory of every veto.
17. **Keep the treatment true.** When the code moves on, rewrite the treatment from the code, as v11 did.

---

## 19. Evidence and Limits

### 19.1 How this paper was made

- The evidence is the logs: the Claude sessions through the omp archive (`archive.transcript`, `archive.messages`), the Antigravity logs of the Gemini sessions, the chat room file and the git history. The paper uses prompts, visible replies, tool calls and results, commits and files, not the models' thinking.
- The final video is described from treatment v11, which was rewritten from the scene code on 11-29, and from `video.json`, `KIT.md` and the scene code.
- The cost numbers were read for this paper: the usage records (tokens and cost) of the assistant messages in the omp session files, and tokens from the PLANNER_RESPONSE records of each Gemini session in `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript_full.jsonl`.
- Quotes keep the original spelling. Rough words are cut as `[...]`.

### 19.2 Where the evidence is thin

- **The grill answers.** Gemini's question modals of 11-20 and 11-21 are not in its log. Only their results are.
- **The human's relayed words.** For 11-19 to 11-22 many verdicts reached Claude only through Gemini. The Gemini log has most originals. Where it does not (for example "patient would be the teto hair drills"), the paper marks the quote as relayed.
- **Gemini file edits.** The Gemini extracts have no file-write lines. Its code work is proven by its replies (file names, line ranges, test counts) and by commit hashes.
- **Model per turn.** The Fable stretches come from the model of tool calls per time window, not from a switch record.
- **Cost.** All dollar figures are API list-price estimates, not bills: omp's own figure for Claude, and the Gemini 4 Neon paid-tier price for Gemini. The Gemini figure assumes that the logged output tokens include the thinking tokens and that the input count excludes the cached tokens. The Sonnet session in Antigravity (G08) and the image model have no cost here.
- **Motion.** Claude judged from stills. Claims of "verified" in reports are mostly checks on stills, gates and determinism, not a record of the video in motion.

### 19.3 Points that stay open

| Open point | State |
|---|---|
| Why the human chose igaku | Open. He chose it before duvet was cancelled `[INFERENCE]` |
| Whether the human read Claude's live reasoning | `[INFERENCE]` yes (`C1 #32` to `#34`, `#70`). No direct evidence |
| `video.json` 30 fps against `project.json` 60 fps | Open. The video and both agents work at 30 fps |
| The 49.565 s determinism fault and the failing `pve rig regress` | Partly open (section 17) |
| Who stashed the Gemini cloth work of 11-21 (`a1d72e8`) | Open |
| Who committed `2b0b360` | Open. The 3D hands in it are Gemini's work |
| Whether the human read the chat room in the studio pane | Open |
| The images the human uploaded to the Gemini sessions | Not read |
| The human's last note on the thumbnail | No recorded answer |

---

## Appendix A. Commit Ledger

239 commits on `igaku` from 11-19 to `a3d24ff`. 210 touch `projects/igaku`. Four more commits on interop branches are for the next project and are left out. "G" marks the commits that Gemini made itself.

| Version or phase | Commits |
|---|---|
| Base | `7c7f836` (duvet salvage), `5fc5cff` (merge) |
| v1/v2 | `30885df`, `da8b66e` |
| v3 to v7 | `e98fe59`, `777f8fe`, `e125395`, `99c622f`, `c694d1c` |
| v8 | `d3cf569`, `8f78340` |
| v9 | `dac1b67` (`puppet.ts`), `b8ef7d3`, `036ae98` |
| v10 and passes | `376de01`, `78fbc36`, `c185981`, `9c0df8f`, `7f198e0`, `8a2bc69`, `5267396` |
| Gemini hands-on, morning (G) | `4344914`, `ed0bf68`, `557ae69`, `180f4d8`. Then `2b0b360` (author open) |
| Rig tool, live GPU sheet, English, print | `47da4f5`, `51fd5c0`, `86f5e36`, `5131da4`, `0029420`, `a4a233c`, `4ebcc0e`, `c90abe9`, `a3f582b`, `2129437`, `00b1739`, `eb113d3` |
| Intro ride | `f49d4be`, `9384695` |
| Gemini hands-on, afternoon (G) | `3ea54d1`, `9f32fd3`, `365db56`, `52f7239`, `bcd65f4`, `b1119e0`, `de31833`, `fe51c89`, `d10fe6f` |
| Cloth and straps | `f31fa8e`, `8e8a561`, `99c103b`, `ef343d4`, `3e5dc8d`, `a3b6493`, `a68b08d`, `7bf32f3`, `ca3cf2e` (G), `57b8629`, `dd059ba`, `e8ad3ab` |
| GPU Teto, 3D parts and head | `5ed3f2d`, `20bcb73`, `517221e`, `61a0931`, `e14edc7`, `e123266`, `785c98c`, `5eae011`, `d373276`, `8009267`, `5ccaec6`, `46b1207`, `6f775a2`, `a4ffc0c` |
| 11-22 evening rebuild | `0a03cc3`, `0215262`, `4d73a76`, `ea46887`, `e35cc18`, `2c338aa`, `55894ae` (G), `b865004` (G), `a1bfa28` (G), `8f16d95` (G), `c3dccc0` |
| Sweep 1 and reorganization | `423da27`, `a93574d`, `9463aaf`, `82b944a`, `b23cd13` |
| Figure system | `be17f0d`, `f9f94f3`, `7eabfbe`, `ce7cbad`, `d0aa4a9`, `63b6d81`, `adcc56f` |
| 11-24 notes, text edges, drill swap | `08ec22d`, `fec88ef`, `e097b62`, `bf3f9c0`, `e4814cb`, `d7131d8`, `6c3aeea`, `505bc5a`, `545a5b9`, `a92deb0`, `4789cc3`, `eca94ba`, `d112a16` |
| 11-26 to 11-27 notes, stair, interlude | `1d4d40d` (G), `6f331b1`, `fa93a50`, `f03f6d5`, `a9f2db5`, `7c88faf`, `5a43703`, `283486e`, `1e3820d`, `b81bd6a`, `ed1bca3`, `b612e24`, `fb27ec1`, `d610cd0` |
| KIDORI NEWS and the desktop | `a089260`, `c8d7475`, `ef79426` |
| Refactor sweep 2 and `@pve/characters` | `e0dfede` to `c57e450` (57 commits) |
| Perf after the sweep | `f0be0dd`, `f4b7ee0`, `5ed63d9`, `9f77b87`, `3923302`, `49a9b6a`, `fafdc24`, `9b8ee64` |
| Verse 2 and chorus 2 restaged | `ade3f4a`, `714567c`, `eb92329`, `77cd8b7`, `3e59515`, `f266ae0`, `eed74e3`, `133d128` |
| Review pass 11-28 | `3533b19`, `e346deb`, `fc68301`, `3a45f71`, `25f7a08` |
| 11-29 sound-locked rebuilds | `27fad69`, `c12b174`, `d97965a`, `b3d0875`, `a2a9b16`, `28bff99`, `8161268` |
| 11-29 Teto, text, perf | `abcd6ce`, `362026b`, `3765968`, `23d82cb`, `a64edc4`, `6027bdf`, `96bd4cd`, `0d36554`, `33200cf`, `e0caba3` |
| 11-29 round 108 and notes | `9fff6d6`, `3d6bb68`, `f92e33b`, `0928b3e` |
| 11-29 hands (G) | `3a618bb`, `aa22bf5` |
| 11-29 finish | `4230f82` (G, thumbnail), `45a4e5f` (treatment v11), `a3d24ff` (pre-publish sweep and this paper) |

## Appendix B. What Moved From igaku Into the Engine and `@pve/characters`

Lines are counts of 11-28 without the bench files. Each new module has a sibling benchmark except `figure/ink`, `figure/part` and `figure/proportions`.

| Module | Lines | Commit | What it is |
|---|---|---|---|
| `puppet` | 1,232 | `dac1b67` | 2.5D rig: 3D skeleton, lathe bodies, two-bone IK, stateless springs. Later 3D hands |
| `rig` | 899 | `51fd5c0` | The back end of `pve rig` |
| `drape` | 858 | `f31fa8e` | Garments draped over limbs, hanging straps |
| `cloth` | 1,019 | `ca3cf2e` | The XPBD solver (written by Gemini), later faster contact and `quickCloth` |
| `clothpaint`, `depthsort` | 258, 142 | `57b8629` | Canvas2D drawing and depth order of solver cloth |
| `figure/style`, `ink`, `paint2d`, `gpu`, `bake` | 177, 17, 155, 573, 166 | `be17f0d` | Inks and halftone, the ink context, the 2D and GPU kits |
| `figure/proportions`, `body`, `volumes`, `gait` | 101, 621, 297, 275 | `be17f0d` | A parametric body, skeleton and IK, colliders, gaits |
| `figure/part`, `character`, `layer`, `mannequin`, `show` | 241, 428, 120, 862, 146 | `be17f0d` | Parts, `figure({...})` and `CharacterGL`, the print layer, mannequins, figure-only stills |
| `figure/garment`, `hand`, `footwear` | 1,047, 1,084, 590 | `f9f94f3` | Skirts (later pinned garments), hands, boots |
| `figure/top`, `sleeve`, `legwear` | 629, 838, 285 | `7eabfbe` | Tops, sleeves, legwear |
| `figure/hair`, `drill` | 916, 615 | `ce7cbad` | Hair and the twin drills (2D and GPU look) |
| `figure/head`, `face` | 806, 1,509 | `d0aa4a9` | The head and one face solve for both renderers |
| `figure/stride`, `hexapod`, `stairs` | 86, 79, 151 | `36df88e`, `585d6ab`, `e922e68` | The lab run, the spidertron, feet on stairs |
| `draw2d`, `chrome2d`, `lyricline` | 257, 121, 119 | `fd3bc77`, `3291fb7`, `c415cd8` | Canvas2D helpers and shatter, desktop windows, timed lyric lines |

36 new modules, about 19,000 lines. Functions added to existing engine files: `Layer2D { gpu: true }` and `canvasTexture` (`gl`), the world pose of marks for `pve motion`, `springImpulse`, `smoother`, `freeFall`, `rnd`, `keys2` and `formatClock` (`util`), `dialUp` (`jpeg`), `perRenderer` (`scene`), `glyphStart` (`lyrics`), `gaitPlant` and `mixFigurePoses` (`figure`).

`@pve/characters` holds Teto: 18 files and about 3,700 lines at the end (data, genes, the GPU genes, face, hair, top, sleeve, acts, poses, motion and a drawer on a generic host). igaku reaches it only through `video/scenes/_cast.ts`. A boundary test forbids imports from `projects/` and the use of `Math.random`, `Date.now` and `performance.now`.

The tools that came from igaku are in section 14.
