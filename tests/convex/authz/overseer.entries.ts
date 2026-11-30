import { vi } from "vitest";

import { api } from "../../../convex/_generated/api";
import type { Area } from "./harness";

/**
 * Authz matrix: the Overseer (plan .omc/plans/overseer.yaml, O1; convex/overseer.ts). GM-only (O-D1): anonymous
 * UNAUTHENTICATED, outsider NOT_FOUND, players FORBIDDEN, GM and co-GM ok. Synthesized ids are not rows of the
 * campaign, so the GM gets the domain's NOT_FOUND code there. createConnection builds its code from the deployment's
 * CONVEX_SITE_URL, which convex-test does not set. The HTTP routes are covered in tests/convex/overseer.test.ts.
 */
const area: Area = {
  area: "overseer",
  setup: async () => {
    vi.stubEnv("CONVEX_SITE_URL", "https://authz.convex.site");
  },
  entries: [
    { fn: api.overseer.connections, access: "gm" },
    { fn: api.overseer.createConnection, access: "gm", okCodes: ["OVERSEER_CONNECTION_LIMIT"] },
    { fn: api.overseer.revokeConnection, access: "gm", okCodes: ["OVERSEER_CONNECTION_NOT_FOUND"] },
    { fn: api.overseer.sessions, access: "gm" },
    { fn: api.overseer.session, access: "gm", okCodes: ["OVERSEER_SESSION_NOT_FOUND"] },
    { fn: api.overseer.transcript, access: "gm", okCodes: ["OVERSEER_SESSION_NOT_FOUND"] },
    { fn: api.overseer.deleteSession, access: "gm", okCodes: ["OVERSEER_SESSION_NOT_FOUND"] },
  ],
};

export default area;
