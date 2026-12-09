import type { FC } from "react";

import { cn } from "~/lib/cn";
import type { RouterOutputs } from "~/trpc/shared";
import { plural } from "~/utils";

import { Avatar } from "../ui/avatar";
import { Badge } from "../ui/badge";
import { cardClassName } from "../ui/card";

interface UserItemProps {
  user: RouterOutputs["user"]["getAllUsers"][0];
}

export const UserItem: FC<UserItemProps> = ({ user }) => {
  const hasDefaultSite = !!user.defaultSite;
  const heading = user.name ?? user.email;

  return (
    <div className={cn(cardClassName, "flex gap-4 p-5")}>
      <Avatar email={user.email} image={user.image} name={user.name} size={40} />

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="truncate">{heading}</h3>
          {!hasDefaultSite && <Badge variant="warning">No default site</Badge>}
        </div>
        {user.name && <p className="truncate text-caption text-ink-muted">{user.email}</p>}

        <div className="mt-3 flex flex-wrap gap-4 text-label text-ink-muted">
          <span>
            <span className="font-semibold text-ink">{user.deviceCount}</span> {plural(user.deviceCount, "device")}{" "}
            owned
          </span>
          <span>
            <span className="font-semibold text-ink">{user.clientCount}</span> {plural(user.clientCount, "client")}{" "}
            created
          </span>
        </div>
      </div>
    </div>
  );
};
