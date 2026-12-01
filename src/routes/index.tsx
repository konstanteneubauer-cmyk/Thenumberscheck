import { createFileRoute, Navigate, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/anmelden", replace: true });
  },
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Anmelden & Registrieren" },
      { name: "description", content: "Melden Sie sich bei TheNumbersCheck an oder registrieren Sie Ihr Unternehmen." },
      { property: "og:title", content: "TheNumbersCheck – Anmelden & Registrieren" },
      { property: "og:description", content: "Ihr einfacher Überblick über alle Filialen." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: IndexRedirect,
});

function IndexRedirect() {
  return <Navigate to="/anmelden" replace />;
}
