// Example notifications as sepia instant photos clipped to the field orders: each one a phone
// screen showing a message Com Tower posts, in the bot's real wording (bot/src/index.ts and
// api/notify/render). Names and game ids are redacted, as a censor would; CO and commentator
// lines are left out. The screens are HTML under a sepia filter, so the text stays real text.

import { Caveat } from 'next/font/google';

const hand = Caveat({ subsets: ['latin'], weight: ['500'] });

/** A censor's bar over a name or game id. Screen readers hear what was withheld. */
function Redacted({ what, w = '4.5em' }: { what: string; w?: string }) {
  return (
    <>
      <span aria-hidden className="ct-redact" style={{ width: w }} />
      <span className="sr-only">[{what} withheld]</span>
    </>
  );
}

function GameLink() {
  return (
    <span className="ct-msg-link">
      awbw.amarriner.com/game.php?games_id=<Redacted what="game id" w="3.2em" />
    </span>
  );
}

type Snap = {
  key: string;
  time: string;
  caption: string;
  body: React.ReactNode;
  /** Where it sits when the photos are clipped around the memo (wide screens). */
  place: string;
  /** Tilt, as a Tailwind rotate utility. */
  tilt: string;
  /** Hidden on the narrowest screens, so a phone gets a tidy few rather than a pile. */
  wideOnly?: boolean;
};

const SNAPS: Snap[] = [
  {
    key: 'turn',
    time: '7:42 PM',
    caption: 'Day 14 — your move',
    body: (
      <>
        Day 14. <Redacted what="player name" />, you&rsquo;re up. <GameLink />
      </>
    ),
    place: 'lg:-right-44 lg:top-6',
    tilt: 'rotate-3',
  },
  {
    key: 'remind',
    time: '9:15 AM',
    caption: 'still waiting…',
    body: (
      <>
        ⏰ Still your move, <Redacted what="player name" /> — 1d 3h on the clock. <GameLink />
      </>
    ),
    place: 'lg:-left-44 lg:top-28',
    tilt: '-rotate-3',
  },
  {
    key: 'daylimit',
    time: '6:03 PM',
    caption: 'three days left',
    body: <>📯 Attention, warlords: 3 days remain before property assessment. Day 30 is the last.</>,
    place: 'lg:-right-40 lg:top-[19rem]',
    tilt: '-rotate-2',
    wideOnly: true,
  },
  {
    key: 'over',
    time: '11:58 PM',
    caption: 'game over',
    body: (
      <>
        🏁 Game <Redacted what="game id" w="3.2em" /> is over.
        <br />
        I&rsquo;ve stopped watching it — run /game &lt;link&gt; when the next one starts.
      </>
    ),
    place: 'lg:-left-40 lg:top-[23rem]',
    tilt: 'rotate-2',
  },
];

export function Snapshots() {
  return (
    <section
      aria-label="Example notifications"
      className="pointer-events-none relative z-10 -mt-4 flex flex-wrap justify-center gap-x-1 gap-y-3 px-1 lg:absolute lg:inset-0 lg:mt-0 lg:block lg:gap-0 lg:px-0"
    >
      {SNAPS.map((s) => (
        <figure
          key={s.key}
          className={`ct-polaroid relative pointer-events-auto w-[9.75rem] sm:w-40 lg:absolute lg:w-48 ${s.place} ${s.tilt}${
            s.wideOnly ? ' hidden sm:block' : ''
          }`}
        >
          <div className="ct-photo">
            <div className="ct-phone">
              <div className="ct-phone-bar">
                <span aria-hidden className="ct-phone-avatar">CT</span>
                <span className="font-semibold">Com Tower</span>
              </div>
              <div className="ct-msg">
                <p>{s.body}</p>
                <span className="ct-msg-time">{s.time}</span>
              </div>
            </div>
          </div>
          <figcaption className={`${hand.className} ct-caption`}>{s.caption}</figcaption>
        </figure>
      ))}
    </section>
  );
}
