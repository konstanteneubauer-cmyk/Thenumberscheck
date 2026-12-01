import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/administrator/")({
  ssr: false,
  head: () => ({ meta: [
    { title: "TheNumbersCheck – Administrator-Einstieg" },
    { name: "description", content: "Einstieg in die geschützte TheNumbersCheck-Administration." },
    { property: "og:title", content: "TheNumbersCheck – Administrator-Einstieg" },
    { property: "og:description", content: "Weiterleitung zu den Registrierungsanträgen für Administratoren." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  beforeLoad: ({ context }) => {
    if (context.isAdmin) {
      throw redirect({ to: "/administrator/registrierungsantraege", replace: true });
    }
  },
  component: () => null,
});