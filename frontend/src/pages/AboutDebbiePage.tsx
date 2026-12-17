import { Link } from "react-router-dom";
import InfoPageShell, { type InfoTab } from "../components/InfoPageShell";
import { BtnLink, Callout, Card, Sec } from "../components/InfoBits";
import PixelIcon, { type PixelIconName } from "../components/PixelIcon";
import BuddySprite from "../components/BuddySprite";
import { useAuth } from "../contexts/AuthContext";
import { DISCORD_JOIN_URL } from "../lib/appInfo";

// About Debbie: one page, four tabs (About, Help and FAQ, Community Rules, Keep the Desk Lit for members).
// Layout and copy follow the "Debbie footer concept" canvas boards (AboutPage, HelpPage, RulesPage). The Keep the
// Desk Lit tab is a link to the existing /keep-the-desk-lit page, so that page stays the single source of its figures.

type Tab = "about" | "help" | "rules";

const GAMES: { name: string; icon: PixelIconName }[] = [
  { name: "Trivia Night", icon: "game-trivia" },
  { name: "UNO", icon: "game-uno" },
  { name: "Family Feud", icon: "game-family-feud" },
  { name: "Impostor WHO?", icon: "game-impostor-who" },
  { name: "Wheel of Fortune", icon: "game-wheel-of-fortune" },
  { name: "Type What You See", icon: "game-type-what-you-see" },
  { name: "Brain Breaks", icon: "goal-brain-break" },
  { name: "In-Between", icon: "game-in-between" },
  { name: "Bomb Party", icon: "game-bomb-party" },
];

function P({ children }: { children: React.ReactNode }) {
  return <p>{children}</p>;
}

function AboutTab() {
  return (
    <>
      <div className="info-intro">
        <div className="info-intro__tile" role="img" aria-label="Debbie">
          <img src="/debbie-mark.svg" alt="" width={96} height={96} />
        </div>
        <div className="info-intro__col">
          <Sec title="Who Debbie is">
            <P>
              Debbie is the companion app for DeskBuddies, a community for Filipino remote workers. DeskBuddies is the
              community. Debbie is the app that connects our Discord server to games, a desk of your own, and small
              things to do together.
            </P>
          </Sec>
          <Sec title="Why we made her">
            <P>
              Remote work can blur into the whole day. Debbie is here to make work-life balance a little more playful,
              and to help us feel less alone while we do it. Nothing here is meant to push you. There is no pressure to
              be online all the time.
            </P>
          </Sec>
        </div>
      </div>
      <Sec title="What you can do here">
        <Card title="Play games with the community">
          <div className="info-chips">
            {GAMES.map((g) => (
              <div className="info-chip" key={g.name}>
                <PixelIcon name={g.icon} size={32} />
                {g.name}
              </div>
            ))}
          </div>
        </Card>
        <div className="info-row">
          <div className="info-row__art"><PixelIcon name="my-desk" size={32} /><PixelIcon name="desk-time" size={32} /></div>
          <p>Set up your desk, run a focus timer, and check in each day.</p>
        </div>
        <div className="info-row">
          <div className="info-row__art"><BuddySprite id="paper" found size={32} /><PixelIcon name="section-firsts" size={32} /></div>
          <p>Collect buddies and stamps as you go through the analog experiences from Side Quests.</p>
        </div>
      </Sec>
      <Sec title="Quiet counts" tone="tan">
        <P>
          Camera off, mic off, reading in silence, working on your own thing: all of it counts. You do not have to
          talk, post or be on voice to belong here. Missing a day only ends a streak. It never takes away what you have
          earned.
        </P>
      </Sec>
      <Sec title="Debbie and Discord">
        <P>
          You sign in with your Discord account, and Debbie checks that you are a DeskBuddies member. Your community,
          your roles and your friends stay in Discord. Debbie sits beside it.
        </P>
      </Sec>
      <Callout>
        <b>Please know.</b> DeskBuddies is a peer community. We look out for each other, but we are not a professional
        counselling or crisis service.
      </Callout>
      <Sec title="Who makes Debbie">
        <P>
          Debbie is looked after by Kai, who leads community decisions and design, and Chaos, who builds the app and
          helps look after it. It began as a passion project.
        </P>
      </Sec>
      <Sec title="Say hi" tone="card">
        <P>Found something broken, or have an idea? Send A Note for Debbie. Want to join the community? Join DeskBuddies.</P>
        <div className="info-actions">
          <BtnLink to="/note-for-debbie">Send A Note for Debbie</BtnLink>
          {DISCORD_JOIN_URL && <BtnLink href={DISCORD_JOIN_URL} fill>Join the DeskBuddies Discord</BtnLink>}
        </div>
      </Sec>
      <section className="info-sec">
        <h3 className="info-h3">Credits</h3>
        <p className="info-muted">Fonts, art and tools that helped make Debbie. The full list is coming once the licences are checked.</p>
      </section>
    </>
  );
}

function Kind({ art, name, children }: { art: React.ReactNode; name: string; children: React.ReactNode }) {
  return (
    <div className="info-kind">
      <div className="info-kind__art">{art}</div>
      <div className="info-kind__text">
        <h3 className="info-h3">{name}</h3>
        <p>{children}</p>
      </div>
    </div>
  );
}

function HelpTab() {
  return (
    <>
      <Sec title="The basics">
        <div className="info-card info-card--big">
          <h3 className="info-h3">What are XP, deskbits, stamps and buddies?</h3>
          <P>Four separate things. Spending one never touches the others.</P>
          <div className="info-grid2">
            <Kind art={<PixelIcon name="buddy-xp" size={48} />} name="Buddy XP">
              What you earn by taking part. It builds your Buddy Level over time and never goes down.
            </Kind>
            <Kind art={<PixelIcon name="deskbits" size={48} />} name="deskbits">
              The currency you earn and can spend on items and gifts. Spending them never lowers your Buddy XP or what you can access.
            </Kind>
            <Kind art={<PixelIcon name="section-firsts" size={48} />} name="Stamps">
              Marks for firsts and milestones, kept in your Buddybook.
            </Kind>
            <Kind art={<BuddySprite id="paper" found size={64} />} name="Buddies">
              Collectible companions. You get them from achievements and from Desk Finds, and a few can only be earned.
            </Kind>
          </div>
        </div>
        <Card title="Do I have to be online all the time?">
          <P>No. Debbie is made to be easy to leave and easy to come back to. There are daily limits on what you can earn, so there is nothing to catch up on.</P>
        </Card>
        <Card title="What counts as taking part?">
          <P>
            Camera off and mic off counts. So do quiet coworking, focus time outside Discord, reading or journaling that
            you log yourself, creative and offline things, helping out, events and quests. You never have to post a
            photo or talk to count.
          </P>
        </Card>
        <Card title="What happens if I miss a day?">
          <P>Only your <b>streak</b> resets. Your <b>Buddy XP</b>, <b>deskbits</b>, <b>stamps</b>, <b>buddies</b> and access stay.</P>
        </Card>
        <Card title="Do I earn anything if I lose a game?">
          <P>Yes. Taking part earns <b>Buddy XP</b>, and winning earns a little more.</P>
        </Card>
      </Sec>
      <Sec title="Privacy and support">
        <Card title="Who can see what I do?">
          <P>
            Goals, journals, books and habits are private unless you choose to share them. Achievements, gifts and gift
            messages can be seen by other signed-in members, and we tell you before you send. See the{" "}
            <Link to="/privacy">Privacy</Link> tab for the full list.
          </P>
        </Card>
        <Card title="Does supporting Debbie give me an advantage?">
          <P>
            No. Support never buys Buddy XP, deskbits, a game advantage, a rank or a buddy you can only earn. See Keep
            the Desk Lit for what a supporter does get.
          </P>
        </Card>
      </Sec>
      <Sec title="Something is broken, or I have an idea" tone="tan">
        <P>Send A Note for Debbie from the account menu. Moderators can also be reached in the DeskBuddies Discord.</P>
        <BtnLink to="/note-for-debbie" fill>Send A Note for Debbie</BtnLink>
      </Sec>
    </>
  );
}

const EXPECT: [string, string][] = [
  ["Respect", "Jokes and familiarity still need boundaries. No harassment, discrimination or intimidation."],
  ["Privacy", "Do not share someone else's personal details, and do not post private messages."],
  ["No scams, spam or unasked-for pitching", "That includes recruiting and selling in DMs."],
  ["Use the right channels", "And keep things safe for work."],
  ["Keep private disagreements private", "Do not turn them into public entertainment, pile on, or ask others to take sides."],
  ["Look out for each other", "Give a heads-up before heavy topics, let people opt out, ask before giving advice, and do not diagnose anyone."],
];

function RulesTab() {
  return (
    <>
      <Sec title="What DeskBuddies is">
        <P>
          A place for Filipino remote workers to work alongside each other, share what we know, and make friends. Quiet
          company is welcome. Being here does not mean being online, posting or spending.
        </P>
      </Sec>
      <Sec title="What we expect">
        <div className="info-grid2 info-grid2--14">
          {EXPECT.map(([h, t]) => (
            <Card key={h} title={h}><p className="info-card__p15">{t}</p></Card>
          ))}
        </div>
      </Sec>
      <Sec title="What DeskBuddies is not">
        <P>
          A job platform, a dating server, or a crisis service. We are a peer community. If you need urgent help,
          please reach out to a local professional or emergency service.
        </P>
      </Sec>
      <Sec title="If something goes wrong">
        <P>
          Message the mods in Discord, or send <Link to="/note-for-debbie">A Note for Debbie</Link>. Moderators can remind,
          warn, remove content, give a timeout, remove or unverify an account, or ban. Serious breaches can skip steps.
        </P>
      </Sec>
      <Sec title="The full handbook" tone="tan">
        <P>The server-handbook channel in the DeskBuddies Discord has the complete rules.</P>
      </Sec>
    </>
  );
}

const COPY: Record<Tab, { title: string; lead: string; body: () => React.ReactElement }> = {
  about: { title: "About Debbie", lead: "A cozy corner for working, resting and showing up, at your own pace.", body: AboutTab },
  help: { title: "Help and FAQ", lead: "Short answers to the things people ask first.", body: HelpTab },
  rules: { title: "Community Rules", lead: "How we look after each other. The full handbook lives in the server-handbook channel in Discord.", body: RulesTab },
};

export default function AboutDebbiePage({ tab }: { tab: Tab }) {
  const { status } = useAuth();
  const tabs: InfoTab[] = [
    { to: "/about", label: "About Debbie", end: true },
    { to: "/about/help", label: "Help and FAQ" },
    { to: "/about/rules", label: "Community Rules" },
  ];
  // Members only: opens the Keep the Desk Lit page itself.
  if (status === "member") tabs.push({ to: "/keep-the-desk-lit", label: "Keep the Desk Lit" });

  const c = COPY[tab];
  const Body = c.body;
  const hero =
    tab === "about" ? (
      <div className="info-hero__panel" role="img" aria-label="App icons: My Desk, the Common Room, Beyond the Desk and Buddybook">
        <PixelIcon name="my-desk" size={48} />
        <PixelIcon name="common-room" size={48} />
        <PixelIcon name="beyond-the-desk" size={48} />
        <PixelIcon name="buddybook" size={48} />
      </div>
    ) : undefined;
  return (
    <InfoPageShell title={c.title} lead={c.lead} tabs={tabs} tabsLabel="Page sections" hero={hero}>
      <Body />
    </InfoPageShell>
  );
}
