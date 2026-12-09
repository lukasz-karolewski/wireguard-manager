import { UsersIcon } from "@heroicons/react/24/outline";
import type { FC } from "react";

import { EmptyState } from "~/components/ui/empty-state";
import type { RouterOutputs } from "~/trpc/shared";

import { UserItem } from "./UserItem";

interface UserGridProps {
  users: RouterOutputs["user"]["getAllUsers"];
}

export const UserGrid: FC<UserGridProps> = ({ users }) => {
  if (users.length === 0) {
    return (
      <EmptyState
        description="People appear here after they sign in for the first time."
        icon={<UsersIcon />}
        title="No users yet"
      />
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {users.map((user) => (
        <UserItem key={user.id} user={user} />
      ))}
    </div>
  );
};
