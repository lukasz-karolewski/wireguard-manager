import type { FC } from "react";

import type { RouterOutputs } from "~/trpc/shared";

import { Avatar } from "../ui/avatar";
import { Badge } from "../ui/badge";

interface UserItemProps {
  user: RouterOutputs["user"]["getAllUsers"][0];
}

export const UserItem: FC<UserItemProps> = ({ user }) => {
  const hasDefaultSite = !!user.defaultSite;
  const heading = user.name ?? user.email;

  return (
    <div className="flex gap-4 rounded-lg border border-border bg-surface-1 p-5 shadow-sm">
      <Avatar email={user.email} image={user.image} name={user.name} size={40} />

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="truncate">{heading}</h3>
          {!hasDefaultSite && <Badge variant="warning">No default site</Badge>}
        </div>
        {user.name && <p className="truncate text-caption text-ink-muted">{user.email}</p>}

        <div className="mt-3 flex flex-wrap gap-4 text-label text-ink-muted">
          <span>
            <span className="font-semibold text-ink">{user.deviceCount}</span>{" "}
            {user.deviceCount === 1 ? "device" : "devices"} owned
          </span>
          <span>
            <span className="font-semibold text-ink">{user.clientCount}</span>{" "}
            {user.clientCount === 1 ? "client" : "clients"} created
          </span>
        </div>
      </div>
    </div>
  );
};
