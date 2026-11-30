// Example notifications as sepia instant photos resting on the field orders: each one a phone
// screen showing a turn ping as Com Tower sends it now, the turn's highlight reel with only the
// game link for text (bot/src/index.ts buildMessage). The reels are stills, not animations, and
// are cropped to the board, so no player names and no CO lines; the game id is redacted. The
// screens are HTML under a sepia filter, so the text stays real text.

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
  /** A still from the turn's highlight reel, in public/reels. */
  still: string;
  alt: string;
  /** Where it sits when the photos are clipped around the memo (wide screens). */
  place: string;
  /** Tilt, as a Tailwind rotate utility. */
  tilt: string;
  /** Hidden on the narrowest screens, so a phone gets a tidy few rather than a pile. */
  wideOnly?: boolean;
};

// Stills from turn reels Com Tower posted, cropped to the board: no player names, no CO.
const SNAPS: Snap[] = [
  {
    key: 'move',
    time: '7:42 PM',
    caption: 'the march on HQ',
    still: '/reels/move.webp',
    alt: 'Turn reel still: an infantry’s move path arrows toward an enemy building',
    place: 'lg:-right-44 lg:top-6',
    tilt: 'rotate-3',
  },
  {
    key: 'unload',
    time: '9:15 AM',
    caption: 'dropped at the front',
    still: '/reels/unload.webp',
    alt: 'Turn reel still: a transport chooses Unload beside the water',
    place: 'lg:-left-44 lg:top-20',
    tilt: '-rotate-3',
  },
  {
    key: 'capture',
    time: '6:03 PM',
    caption: 'capture!',
    still: '/reels/capture.webp',
    alt: 'Turn reel still: an infantry’s action menu with Capture picked',
    place: 'lg:-right-40 lg:top-[19rem]',
    tilt: '-rotate-2',
  },
  {
    key: 'ko',
    time: '11:58 PM',
    caption: 'KO',
    still: '/reels/ko.webp',
    alt: 'Turn reel still: a unit destroyed, marked KO',
    place: 'lg:-left-40 lg:top-[22rem]',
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
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="ct-msg-img" src={s.still} alt={s.alt} width={480} height={288} decoding="async" />
                <p>
                  <GameLink />
                </p>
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
