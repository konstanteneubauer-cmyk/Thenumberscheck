import { createFileRoute, Navigate, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/anmelden", replace: true });
  },
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Zugang" },
      { name: "description", content: "Melden Sie sich bei TheNumbersCheck an oder registrieren Sie Ihr Unternehmen." },
      { property: "og:title", content: "TheNumbersCheck – Zugang" },
      { property: "og:description", content: "Ihr einfacher Überblick über alle Standorte." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: IndexRedirect,
});

function IndexRedirect() {
  return <Navigate to="/anmelden" replace />;
}
