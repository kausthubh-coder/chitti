import { router } from "expo-router";

export type PlaceName = "uses" | "asks" | "voice" | "model" | "askers" | "skills" | "routine" | "thing" | "skill";

export type OpenPlace = (place: PlaceName, at?: { key: string; title?: string }) => void;

export const opener =
  (id: string): OpenPlace =>
  (place, at) =>
    router.push({ pathname: "/details/[id]/[place]", params: { id, place, ...at } });
