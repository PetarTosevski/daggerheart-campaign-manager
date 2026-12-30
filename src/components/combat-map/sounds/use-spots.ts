import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { api } from "../../../../convex/_generated/api";

export type Spot = FunctionReturnType<typeof api.audioSpots.list>[number];

/** Changes one placed sound; the markers show the change at once (rule 12), the server's answer takes over. */
export function useUpdateSpot() {
  return useMutation(api.audioSpots.update).withOptimisticUpdate((store, { spotId, change }) => {
    for (const { args, value } of store.getAllQueries(api.audioSpots.list)) {
      if (value?.some((spot) => spot._id === spotId)) store.setQuery(api.audioSpots.list, args, value.map((spot) => (spot._id === spotId ? { ...spot, ...change } : spot)));
    }
  });
}

/** Takes one placed sound off the map, at once. */
export function useRemoveSpot() {
  return useMutation(api.audioSpots.remove).withOptimisticUpdate((store, { spotId }) => {
    for (const { args, value } of store.getAllQueries(api.audioSpots.list)) {
      if (value?.some((spot) => spot._id === spotId)) store.setQuery(api.audioSpots.list, args, value.filter((spot) => spot._id !== spotId));
    }
  });
}
