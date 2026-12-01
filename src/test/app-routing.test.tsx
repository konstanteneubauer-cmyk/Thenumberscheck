import { QueryClient } from "@tanstack/react-query";
import { createRouter, isRedirect, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";
import { Route as IndexRoute } from "@/routes/index";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/");

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });

  it("redirects / to /anmelden via beforeLoad", () => {
    const beforeLoad = IndexRoute.options.beforeLoad;
    expect(beforeLoad).toBeTypeOf("function");

    let caught: unknown;
    try {
      beforeLoad?.({} as never);
    } catch (err) {
      caught = err;
    }

    expect(isRedirect(caught)).toBe(true);
    if (isRedirect(caught)) {
      expect(caught.options.to).toBe("/anmelden");
      expect(caught.options.replace).toBe(true);
    }
  });

  it("keeps the local demo onboarding available at /einrichtung and login at /anmelden", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    expect(router.matchRoutes("/einrichtung").at(-1)?.routeId).toBe("/einrichtung");
    expect(router.matchRoutes("/anmelden").at(-1)?.routeId).toBe("/anmelden");
  });

  it("keeps company listing and detail under the existing administrator gate", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    const matches = router.matchRoutes("/administrator/unternehmen/00000000-0000-4000-8000-000000000001");
    expect(matches.map(match => match.routeId)).toContain("/administrator");
    expect(matches.at(-1)?.routeId).toBe("/administrator/unternehmen/$companyId");
    expect(router.matchRoutes("/administrator/unternehmen").at(-1)?.routeId).toBe("/administrator/unternehmen/");
  });
});
