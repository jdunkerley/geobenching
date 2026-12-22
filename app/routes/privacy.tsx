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
          To contact us about your data, open an issue on{" "}
          <a href={CONTACT_URL}>the GeoBenching GitHub project</a>. Issues are
          public, so do not include personal details in them. Ask for a private
          way to continue and we will reply.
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
            first name as your display name, which you can change. We do not
            receive or store your email address or your Google password.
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
            account per day. The count is stored against a one-way hash of your
            Google account identifier and deleted after 24 hours.
          </li>
          <li>
            <strong>Technical logs.</strong> Like any website, our hosting
            provider processes your IP address and browser details to serve and
            secure each request. These request logs are kept for a short period.
          </li>
        </ul>
      </Section>

      <Section title="Photos and location">
        <p>
          Before a photo leaves your device, the app resizes it and removes its
          metadata, including any GPS position, camera details and timestamps.
          If the photo has a position, the app reads it on your device only to
          suggest where to place the bench, and you can move the pin. If you
          choose "use my location", your browser shares your position with the
          page for the same purpose. We store only the bench's position, never a
          record of where you are.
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
          <li>The number of visits a bench has had.</li>
          <li>
            When enough people have flagged it, a bench is shown as possibly
            missing, with the number of flags. Who flagged it is not shown.
          </li>
        </ul>
        <p>
          Reports, your account identifier and photos waiting for review are
          visible only to you and our moderators.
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
          person to review, or rejected. If a decision affects you, you will see
          it on your My benches page. A moderator can review held photos and
          remove any content, including notes, that breaks the terms. If you
          think we got it wrong, contact us.
        </p>
      </Section>

      <Section title="Who else handles your data">
        <ul>
          <li>
            <strong>Google</strong> provides sign-in.
          </li>
          <li>
            <strong>Cloudflare</strong> hosts the app, its database and photo
            storage, provides the automated photo check, and keeps request logs.
          </li>
          <li>
            <strong>OpenFreeMap</strong> serves the map. Your browser fetches
            map images directly from it, so it sees your IP address and which
            area of the map you view.
          </li>
        </ul>
        <p>
          These providers may process data outside the UK. Where they do, the
          transfer is covered by safeguards recognised under UK law, such as the
          UK International Data Transfer Addendum to the EU standard contractual
          clauses.
        </p>
      </Section>

      <Section title="How long we keep it">
        <ul>
          <li>
            Your account, benches, visits and flags: until you delete them or
            your account.
          </li>
          <li>Sign-in: a session lasts 30 days, or until you sign out.</li>
          <li>Upload counts: 24 hours.</li>
          <li>
            Our database keeps restore points for up to 30 days, so deleted data
            can remain in them for up to 30 days before it is gone for good.
          </li>
          <li>
            If an account is suspended for breaking the terms, we keep a one-way
            hash of its Google account identifier so it cannot simply sign up
            again. The hash does not reveal the account.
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
      </Section>

      <Section title="Cookies">
        <p id="cookies">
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
          You can change your display name and delete your content and account
          yourself. For anything else, contact us and we will reply within one
          month.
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
