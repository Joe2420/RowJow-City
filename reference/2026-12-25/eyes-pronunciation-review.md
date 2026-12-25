# "Rest Your Eyes": what sounds wrong in 17-EYES, and why

joe, 25 Dec 2026: "the new videos pronounciation is off gain". Measured on the finished voice tracks (the same voice is in 18-EYES-AUTO),
against two voices joe liked: Rex "Three breaths" (round 11) and Koda "Easy habits".
dB and st (semitones) are against the middle word of the same line. No person has listened for this review: it is measurements only.

## Rex (17-EYES-REX)

| Line | What is wrong | Measured | In the liked videos |
|---|---|---|---|
| Set a timer now. | ends going up, like a question | +1.6 st in the finished track | advice lines end at -2 to -16 st |
| Hold it for twenty seconds. | "for" is swallowed | 16 dB under the middle word | the softest word is 7 dB under |
| Out of the window is perfect. | rushed, and the end stays flat; "the" nearly gone | 5.8 syllables a second, end -1.0 st, "the" -8 dB | mostly 2 to 5 a second |
| Every twenty minutes, look at something far away. | two stops inside the line, "away" jumps up, then drops | 2 hesitations, last word +5 st, end -12.9 | this take was recorded alone and slowed down |
| Eyes tired by the afternoon? | "by" is drawn out | 260 ms, against 189 for each part of "tired" | |
| Try this. | "Try" is not heard under soft noise | weak word | |

## Koda (17-EYES-KODA)

| Line | What is wrong | Measured |
|---|---|---|
| Your eyes will thank you tonight. | the voice leans on "eyes will", and "thank" is lower than both | "eyes" +7 st, "will" +6 st, "thank" -2 st |
| Every twenty minutes, look at something far away. | stops inside the line, "far" is stretched | 2 hesitations, "far" 540 ms |
| Set a timer now. | "a" is higher than "timer", and is heard as "it" under the music | +1.4 st |
| Try this. | "Try" is very short | 140 ms (Rex: 280) |
| Screens all day will do that. | "will" is not heard under soft noise | weak word |

## What was fine

- Both opening questions do rise at the end (Rex +6.0 st, Koda +7.2 st).
- "twenty" was said clearly enough to be understood every time in clean sound. The log called it misheard only because the listener writes "20".
  For Rex one "twenty" is weak under soft noise.
- The pauses between sentences are the same as in the liked videos (0.17 s, and 0.35 to 0.41 s between scenes).

## Why it happened

1. **The "20" mistake.** Every take of the two "twenty" lines got 40 penalty points for a word that was right. The scores of these lines
   were 43 to 46, where a good take has 1 to 8. No take could pass as clear, so the program kept asking for slower takes of the sentence alone.
   Both "Every twenty minutes" lines are such takes, and they have the stops inside. Fixed in 8c41ba8.
2. **No directions.** The script had no delivery per sentence, so nothing asked for the stress on "thank" or "timer". Now written by hand.
3. **Two faults that no check looked at.** A statement that only rises in the finished track (Rex's "Set a timer now"), and a small word
   that is nearly gone ("for"). Both are now checked (`delivery.rises`, `delivery.swallowed_words`).

## New voices (18-EYES): before and after

Measured by the program; nobody has listened yet. The words and the voices are the same, only the takes are new.

| | 17-EYES | 18-EYES |
|---|---|---|
| Rex: words not clear, in the finished video | 0 of 42 (log said 2: "twenty" heard as "20", a false alarm) | 0 of 42 |
| Rex: weak under soft noise | Try, twenty | none |
| Koda: words not clear | 0 of 42 (log said 2, the same false alarm) | 0 of 42 |
| Koda: misheard under the music | "a" heard as "it" | none |
| Koda: weak under soft noise | will, a | Screens, Out |
| Rex "Set a timer now", end of the line | +1.6 st (goes up, like a question) | -8.7 st |
| Rex "for" in "Hold it for twenty seconds" | 16 dB under its line | 4 dB under |
| Rex "Out of the window is perfect" | 5.8 syllables a second, end -1.0 st | 4.7, end -4.5 st |
| Koda "Your eyes will thank you tonight" | "eyes" +7 st, "will" +6 st, "thank" -2 st | "eyes" +1, "will" -1, "thank" -1 |

Not better: Koda's "far" is as long as before (560 ms) and Rex's is now 540 ms (was 190). A drawn-out word like this is also in the videos
joe liked ("slow", 459 ms). Rex's "Screens" is soft (8 dB under its line) and that line is slow (2.8 syllables a second).
Koda's first new "Every" was swallowed (66 ms); 24 more slow takes gave one that is clear (119 ms).

`VOICE_AGAIN="part of a line"` makes more slow, clear takes of the lines that contain it, however many there are.
To go back to the old voices: videos/motion/_before-2026-12-25-voice18/ on joe's PC holds the full round-17 job folders.

# Round 19: the three lines joe named in 18-EYES

joe, 25 Dec 2026, on 18-EYES: "look at something .." is not accurate for Rex, and both "Screens all day will do that" are not accurate enough.
All checks had passed these lines. Measured in the finished tracks with `shape.py`, which knows the word borders much better than the listener.
"Normal" is the average of four plain readings of the same sentence by another voice model. Pitch (st) and loudness (dB) are against the line's middle word.

## The fault all three share: the last word fades away

How many dB the last word is under the loudest word of its line:

| Line | dB |
|---|---|
| Rex, Screens all day will do **that** | 15.2 |
| Rex, ... look at something far **away** | 13.9 |
| Koda, Screens all day will do **that** | 6.9 |
| The 25 statements joe liked, without calls to action | 0.0 in the middle case, 6.5 at most |

Apart from calls to action ("Comment LAZY if you'll try it"), these are the three strongest fades of all 39 lines measured.

## Per line

**Rex, "Every twenty minutes, look at something far away."**

| Word | Length (normal) | Loudness (normal) | Pitch (normal) | |
|---|---|---|---|---|
| look | 0.28 s (0.18) | +2.7 (+1.3) | -3.1 (+1.1) | the word that should lead is low |
| at | 0.14 s (0.11) | -4.9 (-0.5) | +3.4 (+0.8) | 6.5 st above "look" |
| something | 0.58 s (0.36) | -2.2 (-2.4) | +2.6 (-1.6) | high and long |
| far | 0.49 s (0.27) | +0.9 (+1.4) | -7.2 (-2.5) | drawn out and very low |
| away | 0.44 s (0.79) | -10.8 (-2.3) | none left | cut short, only a creak |

So the melody leans on "at something" and gives up on "far away".

**Rex, "Screens all day will do that."** "Screens" starts 4.9 dB softer than normal and slides up 11.9 st inside the word (6.7 at most for a first word
in the liked lines). "all" is 1.6 times as long as normal and "will" is louder than it should be (+2.3 dB, normal -2.5). "that" is nearly gone.

**Koda, the same line.** "all" and "day" are 1.6 times and "will" 1.5 times as long as normal, and the pitch moves inside nearly every word
("all" +7.5 st, "will" +3.5, "do" +4.9, "that" -9.3). "Screens" is 2.6 dB softer than normal. This is the mildest of the three.

There is no strange silence inside any of the three lines, and none of them ends going up.

## Why the program chose them

1. Nothing measured the ending's loudness. 30 of the 32 Rex takes of "look at something far away" do not fade; it chose one of the two that do.
2. The listener's word times are rough: it put part of "far" in "away", so "away" looked loud enough.
3. The program makes the idea word ("all day", "twenty minutes") louder afterwards. That took another 0.5 to 1.0 dB from the last word.
4. Read alone, the short "Screens" line trails off by itself, and spellings with commas or "..." made it slower, not better.

## What did not work

A general "how different is this line from the liked ones" number does not find these three lines: some liked lines score worse. It is only used to order good takes.
The limit of 6.7 dB was chosen after seeing these three lines, so it still has to prove itself on the next videos.

## The new takes (19-EYES)

30 fresh takes of each line, ranked together with the takes there already were. Three clean and different ones per line are in
`19-EYES-PICK-REX-LOOK.wav`, `-REX-SCREENS.wav` and `-KODA-SCREENS.wav`; candidate 1 is in the videos. Fade in dB, before and after:

| Line | 18-EYES | Candidate 1 | 2 | 3 |
|---|---|---|---|---|
| Rex, look at something far away | 13.9 | 1.8 (new) | 0.0 (old take 3) | 0.0 (old take 21) |
| Rex, Screens | 15.2 | 2.6 (new) | 3.7 (old take 20) | 3.5 (new) |
| Koda, Screens | 6.9 | 3.4 (new) | 1.7 (new) | 3.7 (old take 102) |

- Rex's candidate 1 for "look": "look" is now 2 st above "at", and "far away" is the loudest part of the line.
- Rex's "Screens" is the hardest line: only 7 of 69 takes pass all checks. Its candidate 1 climbs 4.9 st in "Screens" (was 11.9).
- Reading the line between its neighbours helped Koda (1 of 16 takes fades, 8 of 14 read alone), not Rex (9 of 15).
- `fades` run over the finished tracks of 18-EYES, 19-EYES and the four liked videos: it flags the three lines joe named and nothing else.
- In the Rex video "far away" is now louder than the marked idea "twenty minutes", so the voice log calls that line WEAK. That is on purpose.

These are measurements. No person has listened yet: joe's ear decides. `retake.py use <spec> --pick 2` puts candidate 2 of every line in.
The 18-EYES jobs are kept in `videos/motion/_before-2026-12-25-round19/` on joe's PC.
