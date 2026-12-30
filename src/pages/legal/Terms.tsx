import { Link } from "react-router-dom";
import LegalPage from "./LegalPage";

const CONTACT = "sandro.a.pelaez@gmail.com";

export default function Terms() {
  return (
    <LegalPage title="Terms of Service" updated="30 December 2026">
      <p>
        These terms cover your use of Berkut (berkutai.com), a Kazakh language-learning app run by Sandro Pelaez. By
        creating an account or using Berkut, you agree to them.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>You need to be at least 13 years old to use Berkut.</li>
        <li>Give a real email address and keep your sign-in details to yourself.</li>
        <li>You're responsible for what happens under your account.</li>
      </ul>

      <h2>Using Berkut</h2>
      <p>Please don't:</p>
      <ul>
        <li>try to break, overload or get around the security of the service;</li>
        <li>use bots or scripts to earn XP, streaks or league places;</li>
        <li>copy or republish Berkut's lessons, audio or other content in bulk;</li>
        <li>choose an offensive display name or send abusive reports.</li>
      </ul>
      <p>We may suspend or remove accounts that do these things.</p>

      <h2>Content</h2>
      <p>
        Berkut's lessons, exercises, audio and design belong to Berkut and the people who made them. You may use them
        for your own learning. Reports and comments you send us may be used to improve the lessons.
      </p>

      <h2>The service</h2>
      <p>
        Berkut is free and provided as it is. We work to keep it accurate and available, but we can't promise it will
        always be error-free or online, and we may change or stop features. To the extent the law allows, Berkut is
        not liable for indirect losses or for losing progress data.
      </p>

      <h2>Ending your account</h2>
      <p>
        You can delete your account at any time in Settings. What happens to your data is described in the{" "}
        <Link to="/privacy">Privacy Policy</Link>.
      </p>

      <h2>Changes</h2>
      <p>
        We may update these terms. We'll change the date at the top, and for important changes we'll tell you in the
        app. If you keep using Berkut after that, the new terms apply.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about these terms: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
      </p>
    </LegalPage>
  );
}
