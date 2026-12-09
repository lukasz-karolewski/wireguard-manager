import { headers } from "next/headers";

import { auth } from "~/auth";

import { Avatar } from "./avatar";
import { SignIn, SignOut } from "./buttons-auth";
import Container from "./container";
import Link from "./link";

const links = [
  { activePrefixes: ["/clients"], name: "Clients", url: "/" },
  { name: "Sites", url: "/sites" },
  { name: "Users", url: "/users" },
  { name: "Global settings", url: "/global-settings" },
];

const UserButtons: React.FC = async () => {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  return session?.user ? (
    <div className="ml-auto flex items-center gap-3">
      <Avatar
        className="hidden sm:inline-flex"
        email={session.user.email}
        image={session.user.image}
        name={session.user.name}
        size={28}
      />
      <SignOut size="sm" variant="ghost" />
    </div>
  ) : (
    <div className="ml-auto">
      <SignIn size="sm" />
    </div>
  );
};

/** App shell header: 56px bar on surface-1 with a hairline bottom border and no shadow. */
const TopNav: React.FC = () => {
  return (
    <header className="sticky top-0 z-40 w-full border-b border-border bg-surface-1">
      <Container>
        <nav className="flex h-14 items-center gap-8">
          <Link activeClassName="" className="shrink-0 text-subheading font-semibold tracking-tight text-ink" href="/">
            WireGuard Manager
          </Link>

          <ul className="hidden h-14 items-stretch gap-6 md:flex">
            {links.map((item) => (
              <li className="flex" key={item.url}>
                <Link
                  activePrefixes={item.activePrefixes}
                  className="relative flex items-center text-label font-medium text-ink-muted transition-colors duration-150 hover:text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-transparent data-active:after:bg-accent"
                  href={item.url}
                >
                  {item.name}
                </Link>
              </li>
            ))}
          </ul>

          <UserButtons />
        </nav>
      </Container>
    </header>
  );
};

export default TopNav;
