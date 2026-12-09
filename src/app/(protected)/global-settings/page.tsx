import { GlobalSettingsForm } from "~/components/app/GlobalSettingsForm";
import { Card } from "~/components/ui/card";
import PageHeader from "~/components/ui/page-header";
import { api } from "~/trpc/server";

const GlobalSettingsPage: React.FC = async () => {
  const settings = await api.settings.getAllSettings.query();

  return (
    <>
      <PageHeader description="Settings that apply to every site and client." title="Global settings" />
      <Card className="max-w-2xl">
        <GlobalSettingsForm settings={settings} />
      </Card>
    </>
  );
};

export default GlobalSettingsPage;
