import { SignInPanel } from "~/components/ui/sign-in-panel";
import { SignOutPanel } from "~/components/ui/sign-out-panel";

export default function SignOutPage() {
  return <SignInPanel description={<SignOutPanel />} />;
}
