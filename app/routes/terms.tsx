import { Link } from "react-router";
import { CONTACT_URL, LegalPage, Section } from "~/components/legal-page";

export function meta() {
  return [{ title: "Terms of use · GeoBenching" }];
}

export default function Terms() {
  return (
    <LegalPage title="Terms of use">
      <Section title="About these terms">
        <p>
          GeoBenching is a free community map of benches, run by James Dunkerley
          ("we", "us"). These terms apply whenever you use GeoBenching. By
          signing in or adding content, you agree to them. Our{" "}
          <Link to="/privacy">privacy policy</Link> explains how we handle your
          data.
        </p>
      </Section>

      <Section title="Your account">
        <ul>
          <li>You need a Google account to sign in.</li>
          <li>You must be at least 13 years old to create an account.</li>
          <li>You are responsible for what is done with your account.</li>
          <li>
            Choose a display name that is family friendly, does not pretend to
            be someone else, and does not include contact details.
          </li>
        </ul>
      </Section>

      <Section title="Your content">
        <p>
          You keep ownership of the photos and notes you add. To run the map,
          you give us a worldwide, free licence to store, copy, resize and
          display them as part of GeoBenching. This licence ends when you delete
          the content or your account, apart from copies in short-term backups.
        </p>
        <p>When you add content, you confirm that:</p>
        <ul>
          <li>you took the photo, or have the right to share it</li>
          <li>it shows a real bench at the place you mark</li>
          <li>
            it does not show identifiable people, car number plates or other
            personal details
          </li>
          <li>it is not offensive, illegal, misleading or advertising</li>
          <li>
            notes are family friendly: no swearing, crude language or insults
          </li>
          <li>
            notes do not include email addresses, phone numbers, links, social
            media handles or home addresses
          </li>
        </ul>
      </Section>

      <Section title="Using GeoBenching fairly">
        <p>Please do not:</p>
        <ul>
          <li>add fake benches, or record visits you did not make</li>
          <li>flag benches as missing when you have not checked</li>
          <li>harass other people, or misuse reports</li>
          <li>
            try to get around moderation, limits or a suspension, for example
            with a second account
          </li>
          <li>scrape the site, overload it, or try to break its security</li>
        </ul>
      </Section>

      <Section title="Visiting benches">
        <p>
          The map is built by volunteers. Information about benches can be
          wrong, out of date or incomplete, and a bench on the map may be
          broken, unsafe or gone. You are responsible for your own safety when
          you visit one:
        </p>
        <ul>
          <li>follow local laws</li>
          <li>respect private land</li>
          <li>do not go anywhere unsafe to reach a bench or take a photo</li>
        </ul>
      </Section>

      <Section title="Moderation and suspension">
        <p>
          Photos, notes and display names you choose are checked automatically,
          and may be reviewed by a person. We may decline, hide or remove any
          content.
        </p>
        <p>
          We may suspend an account that breaks these terms. A suspended account
          is signed out and cannot add content. Its benches are taken off the
          map, and its visits and flags are removed. You can still delete a
          suspended account.
        </p>
        <p>
          If you think a decision is wrong, contact us and we will look at it
          again.
        </p>
      </Section>

      <Section title="The service">
        <p>
          GeoBenching is free and provided "as is". We may change, pause or stop
          it at any time, and we do not promise it will always be available or
          free of errors.
        </p>
        <p>
          We take reasonable care in running GeoBenching, but bench information
          comes from other users and we cannot check it. We are not responsible
          for loss that was not reasonably foreseeable when you started using
          GeoBenching, or for loss caused by relying on what other users have
          posted, unless we failed to take reasonable care. GeoBenching is for
          personal use, so we are not liable for any business losses.
        </p>
        <p>
          Nothing in these terms limits liability that cannot be limited by law,
          including liability for death or personal injury caused by negligence,
          or for fraud. Nothing in these terms affects your statutory rights as
          a consumer.
        </p>
      </Section>

      <Section title="Ending">
        <p>
          You can stop using GeoBenching and delete your account at any time
          from <Link to="/me">My benches</Link>.
        </p>
      </Section>

      <Section title="Changes to these terms">
        <p>
          We may update these terms to reflect changes to GeoBenching, to the
          law, or to how we run the service. If we do, we will change the date
          at the top of this page. We will announce significant changes in the
          app at least 14 days before they take effect. If you do not agree to a
          change, you can stop using GeoBenching and delete your account before
          it takes effect.
        </p>
      </Section>

      <Section title="Law and contact">
        <p>
          These terms are governed by the law of England and Wales, and the
          courts of England and Wales have jurisdiction. If you live elsewhere
          in the UK, you can also bring a claim in your local courts.
        </p>
        <p>
          You can contact us, including to complain, through our{" "}
          <Link to="/contact">private contact form</Link>. Bug reports are
          welcome as public issues on{" "}
          <a href={CONTACT_URL}>the GeoBenching GitHub project</a>.
        </p>
      </Section>
    </LegalPage>
  );
}
