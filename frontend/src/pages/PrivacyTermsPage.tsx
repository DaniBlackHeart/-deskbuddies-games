import { Link } from "react-router-dom";
import InfoPageShell, { type InfoTab } from "../components/InfoPageShell";
import { Inl, Sec } from "../components/InfoBits";
import { LEGAL_IS_DRAFT } from "../lib/appInfo";

// Privacy and Terms: one page, two tabs. Public on purpose: people must be able to read both before they sign in.
// Layout and copy follow the "Debbie footer concept" boards (LegalPage, TermsPage). The retention periods are marked
// "proposed" in the design and the whole page still needs a qualified reviewer (Philippine Data Privacy Act), so
// LEGAL_IS_DRAFT shows one small draft note. That note is not in the design; turn it off after the review.

function DraftNote() {
  if (!LEGAL_IS_DRAFT) return null;
  return (
    <p className="info-draft" role="note">
      <b>Draft.</b> This page is still being reviewed and may change before it is final.
    </p>
  );
}

const NOTE = <Link to="/note-for-debbie">A Note for Debbie</Link>;

function PrivacyTab() {
  return (
    <>
      <DraftNote />
      <Sec title="TL;DR" tone="tan">
        <ul>
          <li>You sign in with Discord. Debbie keeps what it needs to run your desk and nothing more.</li>
          <li>Goals, journals, book and habit records are private unless you choose to share them.</li>
          <li>Some things are seen by other signed-in members, and we tell you before you post them.</li>
          <li>Giving support never needs a card, bank or e-wallet detail in Debbie.</li>
        </ul>
      </Sec>
      <Sec title="What we collect">
        <ul>
          <li><b>From Discord when you sign in:</b> your Discord name, avatar and ID, and whether you are a DeskBuddies member and which roles you hold. We use this to let you in and to match your access.</li>
          <li>
            <b>What you do in Debbie:</b> check-ins, focus sessions, game results, <Inl icon="buddy-xp">XP</Inl>,{" "}
            <Inl icon="deskbits">deskbits</Inl>, <Inl icon="section-firsts">stamps</Inl>, <Inl buddy>buddies</Inl> and items, and the settings you choose.
          </li>
          <li><b>What you choose to write:</b> posts, gift messages, Desk Stickies and notes to us.</li>
          <li><b>When you support Keep the Desk Lit:</b> a receipt reference, a screenshot of your payment, and the time you tapped “I sent my support”.</li>
        </ul>
      </Sec>
      <Sec title="What we do not collect">
        <p>Card, bank or e-wallet details. Payment happens outside Debbie, and Debbie never asks for those details.</p>
      </Sec>
      <Sec title="Who can see what">
        <div className="info-tablewrap">
          <table className="info-table">
            <thead><tr><th scope="col">What</th><th scope="col">Who sees it</th></tr></thead>
            <tbody>
              <tr><td>Focus goals, book and habit records, journal entries</td><td>Only you. Sharing is your choice, each time.</td></tr>
              <tr><td><Inl icon="deskbits">Your deskbits balance</Inl> and focus history</td><td>Only you. Visitors to your desk never see them.</td></tr>
              <tr><td>Achievements, gifts and gift messages, Common Room posts</td><td>Other signed-in DeskBuddies members. We show who can see it before you send.</td></tr>
              <tr><td>Desk Stickies you send</td><td>The desk owner. Kept ones become Buddybook pages that other members can see.</td></tr>
              <tr><td>Your name on the Thank-You Board</td><td>Everyone signed in, only if you choose it. No amounts are shown.</td></tr>
              <tr><td>Payment references</td><td>One person who checks your support. Never shown to other members, and never in any log.</td></tr>
            </tbody>
          </table>
        </div>
        <p className="info-muted">“Member-visible” means visible to signed-in DeskBuddies members. It does not mean the public internet.</p>
      </Sec>
      <Sec title="Moderators and admins">
        <p>
          Mods can see what they need to look after the community, such as reports and the A Note for Debbie inbox. They
          cannot see private goals, journals, private photos, Buddybook photos or payment details.
        </p>
      </Sec>
      <Sec title="How we use it">
        <p>
          To run Debbie, keep rewards fair, stop double counting and cheating, look after the community, and fix
          problems. We do not sell your information. We do not use it to rank members by what they spend.
        </p>
      </Sec>
      <Sec title="Who helps us run Debbie">
        <p>
          Debbie runs on services that store or process data for us: Supabase for accounts and the database, Vercel for
          the website, Discord for sign-in and the community, and Claude (from Anthropic), which we use only for
          database work such as matching Discord and site records.
        </p>
      </Sec>
      <Sec title="What your browser stores">
        <p>
          Debbie keeps your sign-in session and display choices, like light or dark mode, in your browser. It uses no
          advertising or tracking cookies.
        </p>
      </Sec>
      <Sec title={<>How long we keep it, and your choices<span className="info-badge">Periods proposed</span></>}>
        <ul>
          <li><b>Private goals, journals, book and habit records:</b> until you delete them, or ask us to delete your data.</li>
          <li><b>Your progress and focus history:</b> while your account exists.</li>
          <li><b>Posts, gift messages and Desk Stickies:</b> until you delete them, or ask us to delete your data. Deleting a post removes it for other members too.</li>
          <li><b>Payment references and screenshots:</b> kept privately and never shown in any log.</li>
          <li><b>Lamplighter records:</b> 90 days after the role ends.</li>
          <li><b>Notes for Debbie and reports:</b> 6 months after they are closed.</li>
          <li><b>If you leave the DeskBuddies server:</b> your account stays for 90 days, then your desk is removed unless you come back.</li>
        </ul>
        <p>
          If you ask us to delete your data, your progress resets, so we will check with you first. Records we need to
          stop rewards being counted twice are kept without your name.
        </p>
        <p>
          You can ask to see your information, correct it, or have it deleted. To ask, send {NOTE}. We aim to reply in
          24-72 hours, business days.
        </p>
      </Sec>
      <Sec title="Age">
        <p>DeskBuddies is for members aged 22 and over. Discord also has its own minimum age.</p>
      </Sec>
      <Sec title="Changes">
        <p>If this page changes in a way that matters, we will tell members in Debbie before it takes effect.</p>
      </Sec>
      <Sec title="Questions" tone="tan">
        <p>Send {NOTE}, or message the Mods in Discord. For privacy questions, ask Kai or Chaos.</p>
      </Sec>
    </>
  );
}

function TermsTab() {
  return (
    <>
      <DraftNote />
      <Sec title="Who Debbie is for">
        <p>
          Debbie is the companion app for DeskBuddies members. You sign in with Discord, and Debbie checks that you
          belong to the DeskBuddies server. If you are not a member, you cannot use Debbie.
        </p>
      </Sec>
      <Sec title="Your account">
        <p>You are responsible for what happens under your Discord sign-in. Keep it to yourself, and tell us if something looks wrong.</p>
      </Sec>
      <Sec title="What you post">
        <p>
          You are responsible for what you write and share in Debbie, such as gift messages, Desk Stickies and notes. Do
          not post anyone else's private details. We show who can see something before you send it.
        </p>
      </Sec>
      <Sec title="Be kind">
        <p>The <Link to="/about/rules">Community Rules</Link> apply in Debbie as they do in Discord.</p>
      </Sec>
      <Sec title="What moderators can do">
        <p>Moderators can remove content, restrict a feature such as leaving Desk Stickies, or remove access to Debbie when the rules are broken.</p>
      </Sec>
      <Sec title="Fair play">
        <p>
          Rewards come from real participation. Do not cheat, double-count, or use more than one account to earn more.
          We may correct a balance or reverse a reward that was given by mistake or earned unfairly.
        </p>
      </Sec>
      <Sec title="Supporting Debbie (Keep the Desk Lit)" tone="tan">
        <p>
          Support is optional, and nothing changes if you do not give. You pay outside Debbie, and Debbie never asks for
          your card, bank or e-wallet details. A person checks your payment before anything is given. Support gives you
          a Lamplighter role in Discord for 30 days from when we confirm it, with the same benefits as Server Boosters.
          It never buys Buddy XP, deskbits, a game advantage, a rank or a buddy you can only earn. Support given twice
          extends the role by another 30 days. To ask about a refund, send {NOTE}.
        </p>
      </Sec>
      <Sec title="Changes and closing">
        <p>
          We may change or stop parts of Debbie. If something changes in a way that matters, we will tell members in
          Debbie and in the server first. The DeskBuddies community on Discord stays. We are planning a minimal
          Discord-only mode, but we are not promising it.
        </p>
      </Sec>
      <Sec title="Questions">
        <p>Send {NOTE}, or message the mods in Discord.</p>
      </Sec>
    </>
  );
}

export default function PrivacyTermsPage({ tab }: { tab: "privacy" | "terms" }) {
  const tabs: InfoTab[] = [
    { to: "/privacy", label: "Privacy" },
    { to: "/terms", label: "Terms of use" },
  ];
  return tab === "privacy" ? (
    <InfoPageShell title="Privacy" lead="What Debbie keeps, who can see it, and what stays yours." tabs={tabs} tabsLabel="Page sections">
      <PrivacyTab />
    </InfoPageShell>
  ) : (
    <InfoPageShell title="Terms of use" lead="The simple agreement between you and Debbie." tabs={tabs} tabsLabel="Page sections">
      <TermsTab />
    </InfoPageShell>
  );
}
