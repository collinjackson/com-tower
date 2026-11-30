// Example notifications as sepia instant photos resting on the field orders: each one a phone
// screen showing a fun-mode message, in the bot's real wording (api/notify/render) with the
// unit hologram it attaches. Names and game ids are redacted, as a censor would; no COs, and
// no commentator lines. The screens are HTML under a sepia filter, so the text stays real text.

import { Caveat } from 'next/font/google';
import { holoPath, SHOWCASE_HOLOS } from '@/lib/holo-showcase';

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
  /** Which showcase hologram rides along, and how to describe it. */
  holo: (typeof SHOWCASE_HOLOS)[number];
  alt: string;
  body: React.ReactNode;
  /** Where it sits when the photos are clipped around the memo (wide screens). */
  place: string;
  /** Tilt, as a Tailwind rotate utility. */
  tilt: string;
  /** Hidden on the narrowest screens, so a phone gets a tidy few rather than a pile. */
  wideOnly?: boolean;
};

const [osCopter, bmTank, geInfantry, ycArtillery] = SHOWCASE_HOLOS;

// Fun mode's turn ping and reminder, as api/notify/render words them.
const SNAPS: Snap[] = [
  {
    key: 'copter',
    time: '7:42 PM',
    caption: 'Day 3 — your move',
    holo: osCopter,
    alt: 'Hologram of an Orange Star B-Copter',
    body: (
      <>
        Day 3. <Redacted what="player name" />, you&rsquo;re up. <GameLink />
      </>
    ),
    place: 'lg:-right-44 lg:top-2',
    tilt: 'rotate-3',
  },
  {
    key: 'tank',
    time: '9:15 AM',
    caption: 'still waiting…',
    holo: bmTank,
    alt: 'Hologram of a Blue Moon Md. Tank',
    body: (
      <>
        ⏰ Still your move, <Redacted what="player name" /> — 1d 3h on the clock. <GameLink />
      </>
    ),
    place: 'lg:-left-44 lg:top-16',
    tilt: '-rotate-3',
  },
  {
    key: 'infantry',
    time: '6:03 PM',
    caption: 'Day 14',
    holo: geInfantry,
    alt: 'Hologram of a Green Earth Infantry',
    body: (
      <>
        Day 14. <Redacted what="player name" />, you&rsquo;re up. <GameLink />
      </>
    ),
    place: 'lg:-right-40 lg:top-[21rem]',
    tilt: '-rotate-2',
  },
  {
    key: 'artillery',
    time: '11:58 PM',
    caption: 'Day 22, last push',
    holo: ycArtillery,
    alt: 'Hologram of a Yellow Comet Artillery',
    body: (
      <>
        Day 22. <Redacted what="player name" />, you&rsquo;re up. <GameLink />
      </>
    ),
    place: 'lg:-left-40 lg:top-[24rem]',
    tilt: 'rotate-2',
    wideOnly: true,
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
                {/* Served by api/holo, cached for a year, so visitors don't reach AWBW. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="ct-msg-img" src={holoPath(s.holo)} alt={s.alt} width={184} height={184} decoding="async" />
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
