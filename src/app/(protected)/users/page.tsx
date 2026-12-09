import { UserGrid } from "~/components/app/UserGrid";
import PageHeader from "~/components/ui/page-header";
import { api } from "~/trpc/server";

const UserPage: React.FC = async () => {
  const users = await api.user.getAllUsers.query();

  return (
    <>
      <PageHeader description={`${users.length} ${users.length === 1 ? "user" : "users"}`} title="Users" />
      <UserGrid users={users} />
    </>
  );
};

export default UserPage;
