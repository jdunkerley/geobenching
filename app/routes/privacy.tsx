import { Link } from "react-router";
import { CONTACT_URL, LegalPage, Section } from "~/components/legal-page";

export function meta() {
  return [{ title: "Privacy policy · GeoBenching" }];
}

export default function Privacy() {
  return (
    <LegalPage title="Privacy policy">
      <Section title="Who we are">
        <p>
          GeoBenching is a community map of benches. It is run by James
          Dunkerley, who is the data controller for the personal data described
          here. This policy explains what we collect, why, who else handles it,
          and the choices you have.
        </p>
        <p>
          To contact us about your data, or to make a complaint, use our{" "}
          <Link to="/contact">private contact form</Link>. Within GeoBenching,
          only our moderators can read what you send. It is stored with our
          hosting provider, Cloudflare. We reply by email within one month, and
          acknowledge a complaint about how we handle your data within 30 days.
          You do not need an account. Bug reports and ideas are welcome as
          public issues on{" "}
          <a href={CONTACT_URL}>the GeoBenching GitHub project</a>.
        </p>
      </Section>

      <Section title="What we collect">
        <p>
          You can browse the map without an account. When you sign in or take
          part, we collect:
        </p>
        <ul>
          <li>
            <strong>Your Google sign-in.</strong> We ask Google only for basic
            profile access. We store your Google account identifier and use your
            first name as your display name, which you can change. Google may
            also send your full name and profile picture, which we do not store.
            We do not receive your email address or your Google password.
          </li>
          <li>
            <strong>Benches you add.</strong> The photo, where the bench is, any
            note you write and when you added it.
          </li>
          <li>
            <strong>Visits.</strong> That you visited a bench, the date, and an
            optional photo.
          </li>
          <li>
            <strong>Flags and reports.</strong> When you say a bench may be
            missing, or report a bench and give a reason.
          </li>
          <li>
            <strong>Sign-in cookies.</strong> See <a href="#cookies">Cookies</a>{" "}
            below.
          </li>
          <li>
            <strong>Upload counts.</strong> To limit abuse we count uploads per
            account over the last 24 hours. Each upload is recorded against a
            one-way hash of your Google account identifier. Records older than
            24 hours no longer count, and are deleted the next time anyone
            uploads a photo.
          </li>
          <li>
            <strong>Technical logs.</strong> Like any website, our hosting
            provider processes your IP address and browser details to serve and
            secure each request. These request logs are kept for a short period.
            If you are not signed in, the contact form also uses your IP
            address, without storing it, to limit how many messages one sender
            can send in a minute.
          </li>
          <li>
            <strong>Messages you send us.</strong> If you use the contact form:
            what it is about, your message, the email address you give for our
            reply, when you sent it, and a link to your account if you are
            signed in. If you delete your account, the link is cleared but the
            message stays, so we can still answer it. We reply from our own
            email account, so our email provider also handles your address and
            our correspondence.
          </li>
          <li>
            <strong>Contact form send counts.</strong> To limit how many
            messages one sender can send in a day, we record when each message
            was sent. If you are signed in, the record is kept against a one-way
            hash of your Google account identifier, like upload counts; if not,
            against a shared anonymous count. These records are deleted once
            they are more than 24 hours old, the next time anyone sends a
            message or a moderator opens the review queue.
          </li>
        </ul>
      </Section>

      <Section title="Photos and location">
        <p>
          Before a photo leaves your device, the app resizes it and removes its
          metadata, including any GPS position, camera details and timestamps.
          If the photo has a position, the app reads it on your device to
          suggest where to place the bench. If it has none, the app asks your
          browser for your current position instead, and your browser asks your
          permission first. Either way you can move the pin, and only the
          bench's position is sent to us.
        </p>
        <p>
          The locate button on the map also asks your browser for your position,
          to centre the map on you. Your position is not sent to us, but showing
          the map loads benches and map images for the area you are looking at.
          That area is sent to us and to OpenFreeMap, and can appear in
          short-term request logs. We do not save your position to your account.
        </p>
        <p>
          Please do not upload photos in which people can be identified, or that
          show car number plates, house numbers or other personal details.
        </p>
      </Section>

      <Section title="What other people can see">
        <ul>
          <li>
            Published benches: the photo, location, note, your display name and
            the month you added it.
          </li>
          <li>
            Visits: your display name, the month of your visit, and your photo
            once it has passed moderation.
          </li>
          <li>
            The number of visits a bench has had, and the month of the most
            recent one.
          </li>
          <li>
            How many people have flagged a bench as missing. Once enough have,
            the bench is shown as possibly missing. Who flagged it is not shown.
          </li>
          <li>
            If a bench is marked as gone, it leaves the map, but its published
            photos can still be opened by anyone who has their link.
          </li>
        </ul>
        <p>
          Reports and your account identifier are visible only to our
          moderators. If a bench is held because it was reported, its owner is
          told only that it was reported, not by whom or why. Photos waiting for
          review are visible only to you and our moderators.
        </p>
      </Section>

      <Section title="How we use your data and our legal basis">
        <ul>
          <li>
            <strong>Running the service you asked for</strong>, such as signing
            you in, showing your benches and recording your visits. Legal basis:
            performance of our agreement with you (the{" "}
            <Link to="/terms">terms of use</Link>).
          </li>
          <li>
            <strong>Keeping the map safe and accurate</strong>, such as checking
            photos, handling reports, limiting uploads and suspending accounts
            that break the terms. Legal basis: our legitimate interest in
            running a safe community service.
          </li>
          <li>
            <strong>Answering your messages</strong>, including rights requests
            and complaints. Legal basis: our legal obligations, and our
            legitimate interest in replying to you.
          </li>
          <li>
            <strong>Security and fixing problems</strong> using technical logs.
            Legal basis: legitimate interests.
          </li>
        </ul>
        <p>
          We do not sell your data, show advertising or build profiles of you.
        </p>
      </Section>

      <Section title="Moderation">
        <p>
          Every uploaded photo is checked automatically using Cloudflare's AI
          service. The check decides whether the photo is published, held for a
          person to review, or rejected. Bench notes, and display names you
          choose on My benches, are checked the same way, and against a list of
          words and patterns, for offensive language and contact details. Text
          that fails is not saved, and you are asked to change it. If the
          automated check is unavailable, a note's bench is held for a person to
          review, and a display name is saved if it passes the list. If a
          decision affects you, you will see it on your My benches page. A
          moderator can review held photos and remove any content, including
          notes, that breaks the terms. If you think we got it wrong, contact
          us.
        </p>
      </Section>

      <Section title="Who else handles your data">
        <ul>
          <li>
            <strong>Google</strong> provides sign-in. Google handles your Google
            account under its own privacy policy.
          </li>
          <li>
            <strong>Our email provider</strong> carries our replies to contact
            messages and stores that correspondence. It may store email outside
            the UK, under the safeguards in its own terms.
          </li>
          <li>
            <strong>Cloudflare</strong> hosts the app, its database and photo
            storage, provides the automated photo and text checks, and keeps
            request logs. Cloudflare is based in the United States and may
            process data there. Transfers to Cloudflare are covered by its{" "}
            <a href="https://www.cloudflare.com/cloudflare-customer-dpa/">
              data processing addendum
            </a>
            . Where a transfer is eligible, it relies on Cloudflare's
            certification under the UK Extension to the EU-US Data Privacy
            Framework. Other restricted transfers use the UK International Data
            Transfer Addendum to the EU standard contractual clauses.
          </li>
          <li>
            <strong>OpenFreeMap</strong> serves the map. Your browser fetches
            map images directly from it, so it sees your IP address and which
            area of the map you view. It is run from Hungary, in the EU, which
            UK law recognises as giving adequate protection. It acts
            independently under its own privacy policy.
          </li>
          <li>
            <strong>GitHub</strong> hosts the project's code. If you open a
            public issue there, GitHub's privacy policy applies to what you
            post.
          </li>
        </ul>
      </Section>

      <Section title="How long we keep it">
        <ul>
          <li>
            Your account, benches and visits: until you delete them or your
            account. A visit is also removed if the bench's owner deletes the
            bench or their account, or if your account is suspended. A suspended
            account's benches are taken off the map and their photos are
            deleted, but their location, note and date are kept until the bench
            or the account is deleted.
          </li>
          <li>
            Missing flags: until someone records a visit to the bench, a
            moderator clears them or marks the bench gone, the bench or your
            account is deleted, or your account is suspended.
          </li>
          <li>
            Reports: until a moderator approves the bench, or the bench or your
            account is deleted.
          </li>
          <li>
            Sign-in: a session can be used for 30 days, or until you sign out.
            Signing out deletes that session. The record of an expired session
            is deleted if it is presented again, or when your account is deleted
            or suspended. Otherwise it stays in our database.
          </li>
          <li>Upload counts and contact form send counts: see above.</li>
          <li>
            Contact messages: until we have dealt with them. Messages more than
            a year old are deleted automatically the next time anyone sends a
            message or a moderator opens the review queue. Deleting your account
            does not delete a message you sent, so that we can still answer it.
            Our email correspondence with you is deleted within a year of your
            request being closed.
          </li>
          <li>
            Our database keeps restore points for up to 30 days, so deleted
            records can remain in them for up to 30 days.
          </li>
          <li>
            Published photos can stay in browser caches, including other
            people's, for up to a day after they are deleted. Copies cached
            before 22 December 2026 can last up to a year.
          </li>
          <li>
            If an account is suspended for breaking the terms, we keep a one-way
            hash of its Google account identifier for as long as the suspension
            stands, so the account cannot simply sign up again. The hash does
            not reveal the account.
          </li>
        </ul>
      </Section>

      <Section title="Deleting your account">
        <p>
          You can delete your account at any time from{" "}
          <Link to="/me">My benches</Link>. This removes your account and the
          following, along with their photos:
        </p>
        <ul>
          <li>your benches</li>
          <li>your visits</li>
          <li>your flags and reports</li>
          <li>other people's visits to your benches</li>
        </ul>
        <p>
          A deleted photo can no longer be opened through GeoBenching. If
          deleting its stored file fails, the file can stay in our storage until
          we remove it. If you want us to check, contact us.
        </p>
      </Section>

      <Section id="cookies" title="Cookies">
        <p>
          We use only cookies that are strictly necessary to sign you in. They
          do not need your consent:
        </p>
        <ul>
          <li>
            <code>session</code> keeps you signed in for up to 30 days.
          </li>
          <li>
            <code>oauth_state</code> and <code>oauth_verifier</code> protect the
            sign-in with Google and last 10 minutes.
          </li>
        </ul>
        <p>We do not use analytics or advertising cookies.</p>
      </Section>

      <Section title="Your rights">
        <p>Under UK data protection law you can ask to:</p>
        <ul>
          <li>see the personal data we hold about you</li>
          <li>have it corrected or deleted</li>
          <li>have it given to you in a portable form</li>
          <li>restrict how we use it, or object to our use of it</li>
        </ul>
        <p>
          On <Link to="/me">My benches</Link> you can yourself:
        </p>
        <ul>
          <li>change your display name</li>
          <li>delete a bench</li>
          <li>remove a visit, with its photo</li>
          <li>delete your account</li>
        </ul>
        <p>
          There is no button to withdraw a missing flag or a report. Recording a
          visit to the bench clears its missing flags, including yours. For a
          report, or anything else, contact us and we will reply within one
          month. We acknowledge a complaint about how we handle your data within
          30 days, look into it, keep you updated, and tell you the outcome
          without undue delay.
        </p>
        <p>
          If you are unhappy with how we handle your data, you can complain to
          the Information Commissioner's Office at{" "}
          <a href="https://ico.org.uk/make-a-complaint/">ico.org.uk</a>. We
          would appreciate the chance to put things right first.
        </p>
      </Section>

      <Section title="Children">
        <p>
          GeoBenching is not meant for children under 13, and they should not
          create an account.
        </p>
      </Section>

      <Section title="Changes to this policy">
        <p>
          If we change this policy, we will update the date at the top of this
          page. If a change is significant, we will say so in the app.
        </p>
      </Section>
    </LegalPage>
  );
}
