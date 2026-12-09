import { OAuthSignInButton } from "~/components/ui/sign-in-button";
import { SignInPanel } from "~/components/ui/sign-in-panel";

export default function SignInPage() {
  return (
    <SignInPanel description="Sign in with Google to manage your sites and clients.">
      <OAuthSignInButton className="w-full" provider="google" size="lg" />
    </SignInPanel>
  );
}
