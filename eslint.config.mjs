import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Plan homebrew HB21: a campaign can replace any card, feature, weapon, armor, loot item or adversary, so code that reads
// the book's entry directly shows the wrong one. These names are the book's lists and lookups of that content.
const SRD_LOOKUPS = new Set([
  "DOMAIN_CARDS", "getDomainCard", "cardsForDomains",
  "WEAPONS", "TIERED_WEAPONS", "getWeapon", "ARMOR", "TIERED_ARMOR", "getArmor", "LOOT",
  "ADVERSARIES", "adversaryTable", "ADVERSARY_INDEX", "srdAdversary",
  "CARD_EFFECTS", "allCardEffects", "cardEffect", "DOMAIN_EFFECT_TABLES", "domainEffectTables",
  "FEATURE_EFFECTS", "allFeatureEffects", "featureEffect", "FEATURE_EFFECT_TABLES", "featureEffectTables",
  "ADVERSARY_EFFECTS", "allAdversaryEffects", "adversaryEffects", "adversaryFeatureEffect", "ADVERSARY_EFFECT_TABLES", "adversaryEffectTables",
]);
const SRD_PATH = /(^|\/)srd(\/|$)/;

// Helpers whose last argument is the campaign's scope or overlay and that read the book without it: the caller passes it,
// or `undefined` / NO_HOMEBREW to say that it has no campaign. Name -> index of that argument. (The server's helpers and
// `overlay` inside a scope are required by TypeScript; these stay optional for the hundreds of rules tests.)
const SCOPE_ARGUMENT = {
  owned: 1, replaceableFeatures: 1, activePassives: 2, passiveMods: 2, versusMods: 4, restFeaturesOf: 1, sheetNumbers: 1,
  derivedDefense: 2, derivedThresholds: 1, derivedTraits: 1, withPassiveTraits: 1, subclassBonuses: 1,
  rollOptions: 3, weaponOverrides: 2, afterDualityRoll: 3,
  placeTideToken: 3, holdsLunarPhases: 1, currentPhase: 1, lunarBonuses: 1, bumpMoonDie: 1, raiseMoonDie: 1,
  canNegateMinor: 2, negateMinor: 2, waxingMoonOption: 2, sessionStartFeatures: 2,
  assertArmor: 3, importAdvancements: 3, sheetFromImport: 4, importProblem: 3, readResultFromReply: 2,
  reactionCard: 1, cardName: 1, targetNames: 2, usedSpellLines: 2, cardDisplay: 1, cardArt: 1, equippedWeapons: 1, sheetMods: 1,
  offersSpiritWeapon: 2, extraTakesAllies: 1, extraCandidates: 3, allyRolledUse: 1, throwFeatures: 1, serverUseOf: 2,
  featurePlan: 3, featureOptions: 2, riderPill: 1, hopeNeed: 1, cardDamageType: 2, cardRollWord: 2,
};

const homebrew = {
  rules: {
    "srd-lookup": {
      meta: { type: "problem", schema: [], messages: { direct: "{{name}} is the book's entry: read the campaign's version through src/lib/homebrew/resolve (or add this file to the reasoned list in eslint.config.mjs)." } },
      create(context) {
        const report = (node, name) => {
          if (name === "*" || SRD_LOOKUPS.has(name)) context.report({ node, messageId: "direct", data: { name: name === "*" ? "A whole SRD module" : name } });
        };
        const fromSrd = (source) => typeof source?.value === "string" && SRD_PATH.test(source.value);
        return {
          ImportDeclaration(node) {
            if (node.importKind === "type" || !fromSrd(node.source)) return;
            for (const s of node.specifiers) {
              if (s.importKind === "type" || s.type === "ImportDefaultSpecifier") continue;
              report(s, s.type === "ImportNamespaceSpecifier" ? "*" : s.imported.name);
            }
          },
          ExportNamedDeclaration(node) {
            if (node.exportKind !== "type" && fromSrd(node.source)) for (const s of node.specifiers) report(s, s.local.name);
          },
          ExportAllDeclaration(node) {
            if (node.exportKind !== "type" && fromSrd(node.source)) report(node, "*");
          },
          ImportExpression(node) {
            if (fromSrd(node.source)) report(node, "*");
          },
        };
      },
    },
    "scope-argument": {
      meta: { type: "problem", schema: [], messages: { missing: "{{name}} reads the book without argument {{n}}: pass the campaign's scope or overlay, or undefined / NO_HOMEBREW when there is no campaign." } },
      create(context) {
        return {
          CallExpression(node) {
            const name = node.callee.type === "Identifier" ? node.callee.name : null;
            const index = name !== null && Object.hasOwn(SCOPE_ARGUMENT, name) ? SCOPE_ARGUMENT[name] : undefined;
            if (index === undefined || node.arguments.length > index || node.arguments.some((a) => a.type === "SpreadElement")) return;
            // Another module's helper only: a local function of the same name is something else (or its own file).
            let scope = context.sourceCode.getScope(node);
            while (scope !== null && !scope.set.has(name)) scope = scope.upper;
            if (scope?.set.get(name)?.defs[0]?.type !== "ImportBinding") return;
            context.report({ node, messageId: "missing", data: { name, n: index + 1 } });
          },
        };
      },
    },
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // CF1: client-callable functions go through the wrappers in
  // convex/lib/functions.ts. A warning by decision; convex/ must have zero.
  // Listed before the domain block so its stricter rule wins on overlap.
  {
    files: ["convex/**/*.ts"],
    ignores: ["convex/lib/functions.ts", "convex/auth.ts", "convex/http.ts"],
    rules: {
      "no-restricted-imports": [
        "warn",
        {
          patterns: [
            {
              regex: "(^|/)_generated/server$",
              importNames: ["query", "mutation", "action"],
              message:
                "Use a wrapper from convex/lib/functions.ts (userQuery, userMutation, a campaign wrapper, ...) instead of a raw builder.",
            },
          ],
        },
      ],
    },
  },
  // CF5 / CD7: no v.any() in function args, and ids come from
  // ctx.db.normalizeId, never from a cast. Warnings; convex/ must have zero.
  {
    files: ["convex/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "warn",
        {
          selector: "Property[key.name='args'] CallExpression[callee.object.name='v'][callee.property.name='any']",
          message: "No v.any() in args: describe the shape with v.object / v.union (CF5).",
        },
        {
          selector: "TSAsExpression > TSTypeReference[typeName.name='Id']",
          message: "Use ctx.db.normalizeId(table, s) instead of `as Id<...>` (CD7).",
        },
      ],
    },
  },
  // Shared game rules and the sign-in policy are bundled into Convex
  // functions, so they must stay framework-free and use relative imports.
  {
    files: [
      "src/lib/domain/**",
      "src/lib/sprite-packs/**",
      "src/lib/lorekeeper/**",
      "src/lib/validation/**",
      "src/lib/frames/**",
      "src/lib/srd/**",
      "convex/lib/allowlist.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react", "react-dom", "react/*", "react-dom/*"],
              message: "Domain and validation code must not depend on React.",
            },
            {
              group: ["next", "next/*"],
              message: "Domain and validation code must not depend on Next.js.",
            },
            {
              group: ["convex/react"],
              message: "Domain and validation code must not use the Convex client.",
            },
            {
              group: ["@/*"],
              message: "Use relative imports so Convex can bundle this module.",
            },
          ],
        },
      ],
    },
  },
  // Plan homebrew HB21: no code path skips the campaign's version unnoticed. Warnings, as every new rule (best practice
  // CH4); the repository has none.
  {
    files: ["src/**/*.{ts,tsx}", "convex/**/*.ts"],
    ignores: [
      // The book itself, and the resolver leaves that read the campaign's row first.
      "src/lib/srd/**",
      "src/lib/homebrew/resolve/**",
    ],
    plugins: { homebrew },
    rules: { "homebrew/srd-lookup": "warn", "homebrew/scope-argument": "warn" },
  },
  // The files that need the book's own entry. Each reads the campaign's row beside it.
  {
    files: [
      // Copying a book entry, or comparing a copy with it, needs the original.
      "convex/homebrewCards.ts",
      "convex/homebrewFeatures.ts",
      "convex/homebrewItems.ts",
      "src/lib/adversaries/custom.ts",
      "src/components/adversaries/custom/{index,editor,editor-opener}.tsx",
      "src/components/homebrew/adversaries/{index,controls}.tsx",
      "src/components/homebrew/cards/index.tsx",
      "src/components/homebrew/items/list.ts",
      // "Book versions of the homebrew entries", which the Lorekeeper gets beside the campaign's.
      "convex/lib/lorekeeper/context.ts",
      // Lists: every book entry's id, each resolved to the campaign's version (or replaced by its block) before it shows.
      "src/lib/domain/level-up/index.ts",
      "src/lib/import/sheet-photo.ts",
      "src/lib/party/wizard-logic.ts",
      "src/components/party/import/review.tsx",
      "src/components/party/inventory/catalog.ts",
      "src/app/(gm)/campaigns/[[]campaignId[]]/party/[[]characterId[]]/sections/equipment.tsx",
      "src/app/(gm)/campaigns/[[]campaignId[]]/adversaries/page.tsx",
      "src/components/adversaries/builder/add-dialog.tsx",
      "src/components/adversaries/catalogue/index.tsx",
      "src/components/adversaries/environments/{index,opened-adversary}.tsx",
      "src/components/adversaries/tracker/rules.ts",
      // Tables over every entry, searched by a stored label: the campaign's rows first, then the book's.
      "convex/lib/tagRiders.ts",
      "convex/lib/adversaryFeatures.ts",
      "src/components/party/dice/situations.ts",
    ],
    rules: { "homebrew/srd-lookup": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".next-e2e/**",
    // Per-port e2e builds (E2E_PORT != 3000).
    ".next-e2e-*/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated by the Convex CLI.
    "convex/_generated/**",
    // vitest coverage report (pnpm test:coverage).
    "coverage/**",
    // Agent git worktrees (each is a full checkout of the repo).
    ".claude/worktrees/**",
    // The Expo app has its own config (apps/mobile/eslint.config.js);
    // `pnpm lint` runs it as `pnpm lint:mobile`.
    "apps/**",
    // Claude Design boards and their one-off scripts: reference only.
    "reference/**",
  ]),
]);

export default eslintConfig;
