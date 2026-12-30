import LegalPage from "./LegalPage";

const CONTACT = "sandro.a.pelaez@gmail.com";

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy" updated="30 December 2026">
      <p>
        Berkut (berkutai.com) is a Kazakh language-learning app run by Sandro Pelaez. This page explains what
        information Berkut keeps about you, why, and what you can do about it.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Your account:</strong> your email address and display name. If you sign up with a password, it is
          stored only as a secure hash by our sign-in provider.
        </li>
        <li>
          <strong>If you sign in with Google:</strong> the name, email address and profile picture on your Google
          account. Berkut asks Google for nothing else, and never sees your Google password.
        </li>
        <li>
          <strong>Your learning:</strong> lessons and exercises you complete, XP, streaks, league, script preference
          (Cyrillic or Latin) and when you were last active.
        </li>
        <li>
          <strong>Reports you send:</strong> if you report a problem with an exercise, we keep the reason, any comment
          you write and your email address, so we can follow up.
        </li>
        <li>
          <strong>Technical data:</strong> our hosting provider keeps short-lived request logs (such as IP address,
          browser and time) to run and protect the service.
        </li>
      </ul>

      <h2>How we use it</h2>
      <p>
        Only to run Berkut: to sign you in, save and sync your progress across devices, show your streaks and
        leagues, fix problems you report, and keep the service secure. We don't sell your information, show ads, or
        use it to build advertising profiles.
      </p>

      <h2>Google user data</h2>
      <p>
        Information Berkut receives from Google is used only to create your account and sign you in. Berkut's use of
        information received from Google APIs adheres to the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements. We don't share it with anyone except the service providers below,
        who process it only on our behalf.
      </p>

      <h2>Who processes it for us</h2>
      <ul>
        <li>
          <strong>Supabase:</strong> sign-in and database, hosted in Singapore.
        </li>
        <li>
          <strong>Cloudflare:</strong> hosts the website and its request logs.
        </li>
        <li>
          <strong>Google:</strong> Google sign-in, if you choose it.
        </li>
        <li>
          <strong>GitHub:</strong> stores encrypted database backups.
        </li>
      </ul>

      <h2>On your device</h2>
      <p>
        Berkut uses your browser's local storage to keep you signed in and to remember your settings and progress
        between visits. We don't use advertising or tracking cookies.
      </p>

      <h2>How long we keep it</h2>
      <p>
        We keep your account and progress until you delete your account. Encrypted backups are made nightly and each
        is removed after 30 days. Exercise reports are kept to improve lessons; if you delete your account, a report
        keeps only the email address it was sent from.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>Change your display name and script preference in Settings.</li>
        <li>
          Delete your account in Settings. This permanently removes your account and learning data straight away,
          and from backups within 30 days.
        </li>
        <li>
          Ask for a copy of your data, a correction, or deletion by emailing{" "}
          <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
        </li>
      </ul>

      <h2>Children</h2>
      <p>
        Berkut is not meant for children under 13, and we don't knowingly collect their information. If you think a
        child has made an account, email us and we'll delete it.
      </p>

      <h2>Changes</h2>
      <p>
        If we change this policy, we'll update the date at the top of this page. For important changes we'll also
        tell you in the app.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about privacy: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
      </p>
    </LegalPage>
  );
}
