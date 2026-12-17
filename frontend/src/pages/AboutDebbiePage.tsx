import { Link } from "react-router-dom";
import InfoPageShell, { type InfoTab } from "../components/InfoPageShell";
import { useAuth } from "../contexts/AuthContext";
import { DISCORD_JOIN_URL } from "../lib/appInfo";

// About Debbie: one page, four tabs (About, Help and FAQ, Community Rules, Keep the Desk Lit for members).
// Copy follows the "Debbie footer concept" canvas boards and claude/Debbie_Footer_Pages draft v0. The Keep the
// Desk Lit tab is a link to the existing /keep-the-desk-lit page, so that page stays the single source of its figures.

type Tab = "about" | "help" | "rules";

const GAMES = [
  "Trivia Night", "UNO", "Family Feud", "Impostor WHO?", "Wheel of Fortune",
  "Type What You See", "Brain Breaks", "In-Between", "Bomb Party",
];

function Sec({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="info-sec">
      <h2 className="info-h2">{title}</h2>
      {children}
    </section>
  );
}

function AboutTab() {
  return (
    <>
      <Sec title="Who Debbie is">
        <p>
          Debbie is the companion app for DeskBuddies, a community for Filipino remote workers. DeskBuddies is the
          community. Debbie is the app that connects our Discord server to games, a desk of your own, and small things
          to do together.
        </p>
      </Sec>
      <Sec title="Why we made her">
        <p>
          Remote work can blur into the whole day. Debbie is here to make work-life balance a little more playful, and
          to help us feel less alone while we do it. Nothing here is meant to push you. There is no pressure to be
          online all the time.
        </p>
      </Sec>
      <Sec title="What you can do here">
        <p>Play games with the community:</p>
        <ul className="info-chips">
          {GAMES.map((g) => <li key={g}>{g}</li>)}
        </ul>
        <p>Set up your desk, run a focus timer, and check in each day.</p>
        <p>Collect buddies and stamps as you go through the analog experiences from Side Quests.</p>
      </Sec>
      <Sec title="Quiet counts">
        <p>
          Camera off, mic off, reading in silence, working on your own thing: all of it counts. You do not have to
          talk, post or be on voice to belong here. Missing a day only ends a streak. It never takes away what you have
          earned.
        </p>
      </Sec>
      <Sec title="Debbie and Discord">
        <p>
          You sign in with your Discord account, and Debbie checks that you are a DeskBuddies member. Your community,
          your roles and your friends stay in Discord. Debbie sits beside it.
        </p>
        <p className="info-note">
          <strong>Please know.</strong> DeskBuddies is a peer community. We look out for each other, but we are not a
          professional counselling or crisis service.
        </p>
      </Sec>
      <Sec title="Who makes Debbie">
        <p>
          Debbie is looked after by Kai, who leads community decisions and design, and Chaos, who builds the app and
          helps look after it. It began as a passion project.
        </p>
      </Sec>
      <Sec title="Say hi">
        <p>Found something broken, or have an idea? Send A Note for Debbie. Want to join the community? Join DeskBuddies.</p>
        <p className="info-actions">
          <Link to="/note-for-debbie" className="btn btn-primary btn-sm">Send A Note for Debbie</Link>
          {DISCORD_JOIN_URL && (
            <a href={DISCORD_JOIN_URL} className="btn btn-sm" target="_blank" rel="noopener noreferrer">
              Join the DeskBuddies Discord
            </a>
          )}
        </p>
      </Sec>
      <Sec title="Credits">
        <p className="text-muted">Fonts, art and tools that helped make Debbie. The full list is coming once the licences are checked.</p>
      </Sec>
    </>
  );
}

function HelpTab() {
  return (
    <>
      <Sec title="The basics">
        <h3 className="info-h3">What are XP, deskbits, stamps and buddies?</h3>
        <p>Four separate things. Spending one never touches the others.</p>
        <dl className="info-defs">
          <dt>Buddy XP</dt>
          <dd>What you earn by taking part. It builds your Buddy Level over time and never goes down.</dd>
          <dt>deskbits</dt>
          <dd>The currency you earn and can spend on items and gifts. Spending them never lowers your Buddy XP or what you can access.</dd>
          <dt>Stamps</dt>
          <dd>Marks for firsts and milestones, kept in your Buddybook.</dd>
          <dt>Buddies</dt>
          <dd>Collectible companions. You get them from achievements and from Desk Finds, and a few can only be earned.</dd>
        </dl>
        <h3 className="info-h3">Do I have to be online all the time?</h3>
        <p>No. Debbie is made to be easy to leave and easy to come back to. There are daily limits on what you can earn, so there is nothing to catch up on.</p>
        <h3 className="info-h3">What counts as taking part?</h3>
        <p>
          Camera off and mic off counts. So do quiet coworking, focus time outside Discord, reading or journaling that
          you log yourself, creative and offline things, helping out, events and quests. You never have to post a photo
          or talk to count.
        </p>
        <h3 className="info-h3">What happens if I miss a day?</h3>
        <p>Only your streak resets. Your Buddy XP, deskbits, stamps, buddies and access stay.</p>
        <h3 className="info-h3">Do I earn anything if I lose a game?</h3>
        <p>Yes. Taking part earns Buddy XP, and winning earns a little more.</p>
      </Sec>
      <Sec title="Privacy and support">
        <h3 className="info-h3">Who can see what I do?</h3>
        <p>
          Goals, journals, books and habits are private unless you choose to share them. Achievements, gifts and gift
          messages can be seen by other signed-in members, and we tell you before you send. See the{" "}
          <Link to="/privacy">Privacy tab</Link> for the full list.
        </p>
        <h3 className="info-h3">Does supporting Debbie give me an advantage?</h3>
        <p>
          No. Support never buys Buddy XP, deskbits, a game advantage, a rank or a buddy you can only earn. See Keep the
          Desk Lit for what a supporter does get.
        </p>
        <h3 className="info-h3">Something is broken, or I have an idea</h3>
        <p>Send A Note for Debbie from the account menu. Moderators can also be reached in the DeskBuddies Discord.</p>
        <p className="info-actions"><Link to="/note-for-debbie" className="btn btn-primary btn-sm">Send A Note for Debbie</Link></p>
      </Sec>
    </>
  );
}

function RulesTab() {
  return (
    <>
      <Sec title="What DeskBuddies is">
        <p>
          A place for Filipino remote workers to work alongside each other, share what we know, and make friends. Quiet
          company is welcome. Being here does not mean being online, posting or spending.
        </p>
      </Sec>
      <Sec title="What we expect">
        <dl className="info-defs">
          <dt>Respect</dt>
          <dd>Jokes and familiarity still need boundaries. No harassment, discrimination or intimidation.</dd>
          <dt>Privacy</dt>
          <dd>Do not share someone else's personal details, and do not post private messages.</dd>
          <dt>No scams, spam or unasked-for pitching</dt>
          <dd>That includes recruiting and selling in DMs.</dd>
          <dt>Use the right channels</dt>
          <dd>And keep things safe for work.</dd>
          <dt>Keep private disagreements private</dt>
          <dd>Do not turn them into public entertainment, pile on, or ask others to take sides.</dd>
          <dt>Look out for each other</dt>
          <dd>Give a heads-up before heavy topics, let people opt out, ask before giving advice, and do not diagnose anyone.</dd>
        </dl>
      </Sec>
      <Sec title="What DeskBuddies is not">
        <p>
          A job platform, a dating server, or a crisis service. We are a peer community. If you need urgent help,
          please reach out to a local professional or emergency service.
        </p>
      </Sec>
      <Sec title="If something goes wrong">
        <p>
          Message the mods in Discord, or send <Link to="/note-for-debbie">A Note for Debbie</Link>. Moderators can
          remind, warn, remove content, give a timeout, remove or unverify an account, or ban. Serious breaches can skip steps.
        </p>
      </Sec>
      <Sec title="The full handbook">
        <p>The server-handbook channel in the DeskBuddies Discord has the complete rules.</p>
      </Sec>
    </>
  );
}

const COPY: Record<Tab, { lead: string; body: () => React.ReactElement }> = {
  about: { lead: "A cozy corner for working, resting and showing up, at your own pace.", body: AboutTab },
  help: { lead: "Short answers to the things people ask first.", body: HelpTab },
  rules: { lead: "How we look after each other. The full handbook lives in the server-handbook channel in Discord.", body: RulesTab },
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

  const Body = COPY[tab].body;
  const title = tab === "about" ? "About Debbie" : tab === "help" ? "Help and FAQ" : "Community Rules";
  return (
    <InfoPageShell title={title} lead={COPY[tab].lead} tabs={tabs} tabsLabel="About Debbie">
      <Body />
    </InfoPageShell>
  );
}
