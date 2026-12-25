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

## New voices (18-EYES): where it stands, 25 Dec 16:18 (paused, joe is playing)

- **Rex: recorded.** 0 of 42 words not clear, 2 weak ("tired", "Every"). "Set a timer now" ends -8.7 st (was +1.6), "for" is 4 dB under (was 16).
  Still a fault: "Out of the window is perfect" is 6.3 syllables a second (was 5.8, the aim is 4.5), and none of its 40 takes is good.
- **Koda: stopped part way.** All 24 group takes are kept. The first round of single-line takes was running: 8 of 8 for "Hold it for twenty
  seconds", 3 of 8 for "Out of the window is perfect", 0 of 8 for "Set a timer now". No new voice track is joined yet: voice.wav is still round 17's.
- **Go on** (from sandbox/motion, with VOICE_SEED=2512 VOICE_TAKES=8 VOICE_MOST=24; one at a time):
  1. `make.py ../../reference/2026-12-25/eye-break.json --only koda --redo voice --stop voice --name 18-EYES` (uses the takes it has)
  2. the same with `--only rex` and VOICE_AGAIN="out of the window": more slow, clear takes of that line
  3. check every word, then `--redo plates --name 18-EYES` for both, then the old-against-new sound files
