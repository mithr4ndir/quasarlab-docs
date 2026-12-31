# Making games with AI agents

Between May and December 2026 I worked on five games with AI agents. I bring the idea, choose the look, play every version and say what is wrong. The agents write the code, make the models and run the tests.

**The biggest lesson:** the technology worked each time. What was missing was fun, feeling or enough to do, and that only showed when a person played.

For the short visual version, see [How we build games](how-we-build-games/index.html).

## The games

| Game | Kind | What I said after playing | What it taught |
|---|---|---|---|
| **Quasaria** | 2D story RPG, Godot | The art was great. The sounds were "like a casino", and the story did not hold me. | Use real recordings and real composers. Let the player live a moment before losing it. |
| **Flooded Mine** (Blackdamp) | First-person horror, Unity | The first build looked "pretty cheap". | One approved picture beats any amount of description. |
| **Village Defense** | Third-person tower defense, Unity | "Too little to do", but cool that it was built so quickly. | Decide what is special in one sentence before building. |
| **Dragon Crusade** | First-person fantasy story, Unity | Good, but buggy in parts. "Trees look cardboard", and I could not jump. | Watch movement at true speed. Still pictures hide faults. |
| **Lord of the Meteors**, in progress | Third-person adventure, Unity | The characters looked "too unrefined, too simple". | More layers do not repair a wrong base. |

## Making it good

1. **Test the fun first.** Bots can prove that a match ends and is fair. They cannot say if it is fun, scary or moving. Get 5 to 10 playable minutes in front of a person before making lots of art.
2. **Give the player something to do at every moment.** Puzzles, small bosses and jumping were all added after I missed them.
3. **Show the player where to go.** One fight gave five seconds to reach a place that nothing pointed to.
4. **Offer choices, not questions.** Three to five real examples got quick, clear answers from me. Open questions did not.
5. **Do not over-correct.** Twice, a complaint about sounds being too high came back as dull thuds. Change one thing, compare it with the last version, and ask again.
6. **Set the standard with one finished thing.** One hero, one room or one enemy, completely done and approved. Then make the others to match.
7. **When someone says "all of it" is wrong, the base is wrong.** Go back to the target and start with the worst fault.
8. **Do not hand over what you know is not good enough.** Lord of the Meteors got 27 builds in one evening. Again and again, the report itself said that the characters were still far from the goal.

## Building it

1. **Start with a gray version.** Plain boxes stand in for every part and are swapped for real ones later. A test fails if a stand-in is left behind.
2. **Keep the rules apart from the engine.** In plain C#, the rules can be tested, and thousands of matches played, without opening Unity.
3. **Test the worst case early.** Village Defense had to run 200 goblins at once before the rest was built.
4. **Keep the numbers in one place.** They change constantly.
5. **Let the game play itself and take pictures, then open the pictures.** Passing tests did not notice a build that was far too dark.
6. **Watch it move, at true speed.** In Dragon Crusade the agents judged single pictures. In my first play I found people walking on the spot.
7. **Start it once from cold.** The dragon's first entrance made the picture stutter, because the dragon had never been drawn before.
8. **A fault that comes and goes needs many tries.** A few good runs once led to a wrong fix.
9. **Make everything by script,** so that it can be made again.
10. **Tests must not touch a real save file.** Give each run its own user folder.

## Working with several agents

1. **Agree on the contracts first.** Then each agent owns certain folders and works in its own copy.
2. **Keep one short rules file and one notices file,** newest first.
3. **Separate builders from checkers.** In Village Defense, agents who had built nothing found 22 real problems.
4. **Publish a rough version early.** Whoever waits for a part works with a stand-in until then.
5. **Leave time to join the parts.** Two agents made the same object, and parts that were fine alone clashed together.
6. **Limit how many heavy programs run at once,** and keep the machine quiet while speed is being measured.
7. **Make "what I did not check" part of every report.**

## Characters

The best and the worst results came from the same tools. The difference was the way of working.

- **A background person never becomes a hero.** The good characters were sculpted for their part from an approved drawing. The poor ones were crowd people with better clothes on top.
- **Draw it from the front, side and back first,** and approve that before any modelling.
- **Get the rough shape right before the detail.** Compare its outline with the drawing, at the size it has in the game.
- **Design body and clothes as one thing.** Shoulders, armpits and hoods clash first, so test with arms up, turning and running.
- **Agree on the triangle budget first.** One hero came out at 179,000 instead of the agreed 80,000.
- **Plan time for hair.** It has been the weakest part of every human so far.

## Sound and music

- **The AI cannot hear.** It can measure loudness, clipping and brightness. Only a person can say if a sound is right.
- **Compare by ear on one page.** A page with A, B and C buttons and "copy my picks" worked best.
- **Describe the material, the distance and the action.** "Old rusty metal crate lid pried open, creak then heavy clang, close up" is a good prompt. Asking for crisp, close, dry recordings fixed dull footsteps.
- **Use real recordings for water and rain.** AI water sounded rough, and AI rain sounded like a campfire.
- **Make several variants of any sound that repeats,** and pick one at random.
- **Real composers beat music written in code.** I loved the tracks we found under CC0 and CC BY 4.0. CC BY needs a credit in the game.

## Rights, money and safety

1. **Write down the source and licence of every asset as it goes in.** A pack that is called CC0 can still hold files that are not, so read each file's own licence.
2. **Take ideas from other games, never names, designs, maps or audio.**
3. **Agree on a limit before anything costs money.** Agents ask before they spend or install.
4. **Run downloaded AI models only in a sandbox** or on a machine that is thrown away afterwards.

## What I do now, in order

1. One page with the idea in my own words, what is decided and what is still open.
2. One target picture, chosen from several clearly different ones.
3. A gray version of the main loop. **I play it.**
4. Changes, until I want to play again.
5. One finished slice: one place, one enemy, final art, chosen sounds. **I play it.**
6. Only then more content, with several agents if that helps.
7. Fresh agents check it. Then speed, licences and the release build.
