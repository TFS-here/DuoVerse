import { StatusLayout } from "@/components/layouts/status-layout";
import { StatusView } from "@/components/shared/status-view";

export default function NotFoundPage() {
  return (
    <StatusLayout>
      <StatusView
        code="404"
        title="This page doesn’t exist"
        description="The link may be broken or the screen may not have been built yet."
      />
    </StatusLayout>
  );
}
