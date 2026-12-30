import type { PostTexts, ScriptScene } from "./texts.js";

/**
 * Finished scripts the Town makes first, one after the other. On 30 Dec 2026 the free model's scripts were tried twice and
 * stayed too weak to post, while the videos that work on TikTok came from scripts like these: one everyday moment, one exact
 * step for today, and a question people like to answer. Around 55 to 70 words, a little over 20 seconds spoken.
 * Add new ones at the end. When all are used, the free scriptwriter takes over.
 */
export interface ReadyScript { title: string; scenes: ScriptScene[]; post: PostTexts }

const s = (heading: string, narration: string): ScriptScene => ({ heading, narration });

export const READY_SCRIPTS: ReadyScript[] = [
  { title: "Where Are My Keys", scenes: [
    s("Where are my keys?", "Where are my *keys*? You say it every single morning."),
    s("They aren't lost", "They're not lost. They just get a new home every *night*. The couch. A jacket. The fridge, once."),
    s("One bowl", "So pick one *bowl*. Put it by the front door tonight."),
    s("Keys before shoes", "New rule. The keys go in the bowl before your *shoes* come off. Door, bowl, shoes."),
    s("The weirdest place", "Now tell me. What's the weirdest place you ever found your *keys*?"),
  ], post: { title: "You don't lose your keys. You do this", caption: "Put a bowl by the door tonight. Keys go in before your shoes come off. Weirdest place you ever found them?", hashtags: ["organized", "habits", "relatable"] } },
  { title: "One More Video", scenes: [
    s("One more video?", "Just one more *video*. And suddenly, it's midnight."),
    s("Of course it wins", "You're not weak. Your phone sleeps right next to your *pillow*. Of course it wins."),
    s("Move the charger", "So move it. Tonight, before you brush your teeth, plug your charger in the *kitchen*."),
    s("A cold walk", "Now the next video is a long, cold walk away. And your bed is already *warm*."),
    s("The bed wins", "Tonight, the bed wins. Comment *VIDEO* if you needed to hear this."),
  ], post: { title: "Why one more video always wins", caption: "Tonight, plug your charger in the kitchen before you brush your teeth. Where does your phone sleep?", hashtags: ["sleep", "screentime", "habits"] } },
  { title: "The Chair", scenes: [
    s("You have this chair", "Everybody has a *chair* like this. You know the one."),
    s("Not dirty, not clean", "Too worn for the closet. Too clean for the wash. So your clothes just live on the *chair*."),
    s("One free hanger", "Try this. Tonight, clear one *hanger*. It's only for clothes you've worn once."),
    s("Hanger full?", "Is the hanger full? Then something goes in the *wash*. No thinking. No mountain."),
    s("Just a chair again", "And your chair can be a chair again. Comment *CHAIR* if yours is buried right now."),
  ], post: { title: "Everybody has this chair", caption: "Tonight, clear one hanger just for clothes you've worn once. Full? Something goes in the wash. How bad is your chair?", hashtags: ["cleaning", "relatable", "home"] } },
  { title: "The Message You Never Answered", scenes: [
    s("You forgot to reply", "You read the *message*. You even smiled. And then you never answered."),
    s("You're not rude", "You're not rude. In your head, you already *replied*. So your brain moved on."),
    s("Mark it unread", "Here's the fix. If you can't answer right now, mark it *unread*. Right there, before you close the chat."),
    s("The little dot", "Now that little *dot* remembers it for you. You don't have to."),
    s("Go answer it", "So go and answer that one *message*. Yes. That one."),
  ], post: { title: "You read it. You never replied", caption: "Can't answer right now? Mark the message unread before you close the chat. Who is still waiting for your reply?", hashtags: ["texting", "relatable", "habits"] } },
  { title: "One Song", scenes: [
    s("Your room is a mess?", "Your room is a *mess*. And you've been walking around it for days."),
    s("It looks too big", "You look at it and think, that takes all day. So you do *nothing*."),
    s("Press play", "Try this tonight. Play one *song*. Tidy until it ends."),
    s("Then stop", "And then stop. Really, *stop*. A small win you repeat beats the big clean you never start."),
    s("Which song?", "Tomorrow, you do it again, and the *mess* gets smaller. So, what are you putting on first?"),
  ], post: { title: "Tidy your room in one song", caption: "Tonight, play one song and tidy until it ends. Then stop. Which song are you picking?", hashtags: ["cleaning", "motivation", "music"] } },
  { title: "Why Did I Come In Here", scenes: [
    s("Why am I in here?", "You walk into the *kitchen*. You stop. And you have no idea why."),
    s("Nothing is wrong", "Relax, it happens to everybody. New room, new things to look at, and the old *thought* slips away."),
    s("Say it out loud", "Next time, say it out loud before you stand up. I'm getting the *scissors*."),
    s("A bit silly", "Yes, you'll sound a little *silly*. But you'll come back with the scissors."),
    s("Was it today?", "Comment *KITCHEN* if this happened to you today. If you still remember."),
  ], post: { title: "You walk in and forget why", caption: "Say it out loud before you stand up: I'm getting the scissors. What did you forget today?", hashtags: ["relatable", "memory", "funny"] } },
  { title: "The Worst First Line", scenes: [
    s("Still not started?", "You've been about to *start* all day. The page is still empty."),
    s("The trap", "You're waiting for a good first line. That's the *trap*. Good lines don't come to an empty page."),
    s("Write a bad one", "So write a bad one. On purpose. Open it now, and type the *worst* first line you can."),
    s("Now fix it", "See? The page isn't empty anymore. And fixing is so much easier than *starting*."),
    s("What is it?", "So what have you been about to *start*? Tell me."),
  ], post: { title: "Can't start? Write it badly", caption: "Open it now and type the worst first line you can. Fixing is easier than starting. What have you been putting off?", hashtags: ["procrastination", "focus", "studytok"] } },
  { title: "The Done List", scenes: [
    s("Busy all day, for what?", "You were busy all day. So why does it feel like *nothing*?"),
    s("Your list is mean", "Because your list only shows what's *missing*. It never says well done."),
    s("Write what you did", "So tonight, before bed, grab some paper. Write down what you *did* today."),
    s("It all counts", "You answered that email. You made dinner. You called your *mum*. It all counts."),
    s("Not nothing", "Look at that. Not *nothing*. So tell me one thing you did today."),
  ], post: { title: "Busy all day and it feels like nothing?", caption: "Tonight, write down what you did today, not what's left. What's one thing you did?", hashtags: ["productivity", "selfcare", "mindset"] } },
  { title: "Midnight Cart", scenes: [
    s("What's in your cart?", "It's late. It's in your *cart*. And you really, really want it."),
    s("Tired you is shopping", "But late at night, everything looks like a good idea. That's just *tired* you, holding the card."),
    s("Fill it, don't pay", "So here's the rule. After dinner, you can fill the cart. You just can't *pay*."),
    s("Ask morning you", "Look again at breakfast. Still want it? Then *buy* it. No guilt."),
    s("Be honest", "So, what's sitting in your *cart* right now? Be honest."),
  ], post: { title: "Tired you is a terrible shopper", caption: "After dinner you can fill the cart, but you pay at breakfast. What's in your cart right now?", hashtags: ["shopping", "relatable", "habits"] } },
  { title: "What Was For Lunch", scenes: [
    s("What was for lunch?", "Quick. What did you have for *lunch* yesterday? Can't remember?"),
    s("Your screen ate it", "That's because you weren't really there. You were *scrolling*, and the food just disappeared."),
    s("Face down", "Today, try one thing. Put your phone *face down* until the plate is empty."),
    s("A real break", "You'll taste it. You'll look up. And it finally feels like a real *break*."),
    s("Do you remember?", "So what was for *lunch*? Comment it, if you can still remember."),
  ], post: { title: "What did you eat yesterday?", caption: "Put your phone face down until the plate is empty. Do you still remember yesterday's lunch?", hashtags: ["lunch", "screentime", "slowdown"] } },
];
