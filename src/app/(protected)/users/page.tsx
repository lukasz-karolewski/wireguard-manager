import { UserGrid } from "~/components/app/UserGrid";
import PageHeader from "~/components/ui/page-header";
import { api } from "~/trpc/server";
import { plural } from "~/utils";

const UserPage: React.FC = async () => {
  const users = await api.user.getAllUsers.query();

  return (
    <>
      <PageHeader description={`${users.length} ${plural(users.length, "user")}`} title="Users" />
      <UserGrid users={users} />
    </>
  );
};

export default UserPage;
