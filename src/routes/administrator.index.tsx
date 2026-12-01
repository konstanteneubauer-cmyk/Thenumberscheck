import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/administrator/")({
  ssr: false,
  beforeLoad: ({ context }) => {
    if (context.isAdmin) {
      throw redirect({ to: "/administrator/registrierungsantraege", replace: true });
    }
  },
  component: () => null,
});