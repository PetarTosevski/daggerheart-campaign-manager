import { useSyncExternalStore } from "react";

/** convex/react for the Backstory page's tests: queries by name, recorded mutations, their optimistic updates applied. */

export const fake = {
  queries: {} as Record<string, unknown>,
  /** Query names that throw. */
  broken: new Set<string>(),
  /** Mutation results and refusals, by name. */
  results: {} as Record<string, unknown>,
  refuse: {} as Record<string, Error>,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  version: 0,
  listeners: new Set<() => void>(),
};

export function resetFake(queries: Record<string, unknown>) {
  Object.assign(fake, { queries: { ...queries }, results: {}, refuse: {}, calls: [], version: 0 });
  fake.broken.clear();
}

const nameOf = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);

export function setQuery(name: string, value: unknown) {
  fake.queries[name] = value;
  fake.version++;
  for (const listener of fake.listeners) listener();
}

function read(name: string, args: unknown) {
  if (fake.broken.has(name)) throw new Error("query broke");
  const value = fake.queries[name];
  return typeof value === "function" ? (value as (a: unknown) => unknown)(args) : value;
}

function useVersion() {
  useSyncExternalStore(
    (listener) => {
      fake.listeners.add(listener);
      return () => fake.listeners.delete(listener);
    },
    () => fake.version,
  );
}

const store = {
  getQuery: (ref: unknown, args: unknown) => read(nameOf(ref), args),
  setQuery: (ref: unknown, _args: unknown, value: unknown) => setQuery(nameOf(ref), value),
};

export const convexReact = {
  useQuery: (ref: unknown, args: unknown) => {
    useVersion();
    return args === "skip" ? undefined : read(nameOf(ref), args);
  },
  usePaginatedQuery: (ref: unknown, args: unknown) => {
    useVersion();
    const results = read(nameOf(ref), args) as unknown[] | undefined;
    return { results: results ?? [], status: results === undefined ? "LoadingFirstPage" : "Exhausted", loadMore: () => undefined };
  },
  useMutation: (ref: unknown) => {
    const name = nameOf(ref);
    let update: ((s: typeof store, args: Record<string, unknown>) => void) | null = null;
    const run = async (args: Record<string, unknown>) => {
      fake.calls.push({ name, args });
      const before = { ...fake.queries };
      update?.(store, args);
      await Promise.resolve();
      if (fake.refuse[name]) {
        for (const [key, value] of Object.entries(before)) setQuery(key, value);
        throw fake.refuse[name];
      }
      return fake.results[name] ?? null;
    };
    return Object.assign(run, {
      withOptimisticUpdate: (fn: typeof update) => {
        update = fn;
        return run;
      },
    });
  },
  insertAtTop: ({ paginatedQuery, item }: { paginatedQuery: unknown; item: unknown }) => {
    const name = nameOf(paginatedQuery);
    setQuery(name, [item, ...((fake.queries[name] as unknown[] | undefined) ?? [])]);
  },
  optimisticallyUpdateValueInPaginatedQuery: (_s: unknown, ref: unknown, _args: unknown, change: (row: unknown) => unknown) => {
    const name = nameOf(ref);
    setQuery(name, ((fake.queries[name] as unknown[] | undefined) ?? []).map(change));
  },
};
