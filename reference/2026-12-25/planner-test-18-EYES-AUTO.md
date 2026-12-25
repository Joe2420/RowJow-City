# The planner alone: 18-EYES-AUTO (planner ec6e811, nothing corrected by hand)

The voice was reused from 17-EYES. Compared with the hand-corrected 17-EYES. Checked from one still per shot and the first and last picture of each pose.

| Pose | What is said | Pose text | Prop | Prop in 17-EYES |
|---|---|---|---|---|
| p1 | Eyes tired by the afternoon? | squints, rubbing his eyes with both hands | glass, empty | clock |
| p2 | Screens all day will do that. | open hand, palm up | phone with notifications | the same |
| p3 | Try this. Every twenty minutes, look | points toward the window | stopwatch | 20 MIN |
| p4 | at something far away. | points at the camera | SOMETHING | sunrise |
| p5 | Hold it for twenty seconds. Out | raises both arms | stopwatch | 20 SEC |
| p6 | of the window is perfect. | taps his temple | PERFECT | sparks |
| p7 | Set a timer now. | hand over his heart | stopwatch | the same |
| p8 | Your eyes will thank you tonight. | both hands up, palms out | TONIGHT | check marks |

## Does a hand move?

The vision model said it found a hand in 12 of 16 poses. In 11 of those it pointed at the middle of the picture, so the face bends and the hands stay still.

| | Rex | Koda |
|---|---|---|
| Face moves, hands still | p1, p2, p4, p7, p8 | p1, p2, p4, p5, p7, p8 |
| Hand found, but an eye moves with it | p6 | - |
| Not found; the typical place moves a hand | p3 | p3, p6 |
| Not found; the typical place moves the sleeve, hardly the hand | p5 | - |

## What looks wrong

- Two cuts fall inside a sentence: "look / at something" and "Out / of the window". `cuts` takes the sentence end, then moves on to the idea word + 2.
- The empty glass looks like a dark phone and has nothing to do with tired eyes ("a water drop" contains "water", so it calls the glass).
- The stopwatch comes three times, and shows 1:59, also when the line says twenty.
- SOMETHING says nothing. "far away" would.
- Rex p1 has angry, half-shut eyes: "squints" is still in the text. Koda p5: both paws are cut off straight at the sides.
- Two idea words in one sentence of a two-sentence scene stop the voice step with an error (seen in the hand-written script; a model's answer can do the same).

## Minutes

| Step | Rex | Koda |
|---|---|---|
| Pictures of the character | 3.4 | 3.5 |
| Pictures of the sets | 2.1 | 2.2 |
| Cut-outs | 0.3 | 0.3 |
| Finding hands and moving them | 1.4 | 1.6 |
| Moving backgrounds | 0.3 | 0.2 |
| 3D props | 0.9 | 0.9 |
| Music | 0.9 | 1.1 |
| Editing, sound, listening | 0.7 | 0.6 |
| Total (voice not counted) | 10.0 | 10.4 |
