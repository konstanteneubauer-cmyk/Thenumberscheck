import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/administrator/unternehmen")({ ssr: false, component: Outlet });