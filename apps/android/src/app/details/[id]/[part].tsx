import { useLocalSearchParams } from "expo-router";
import { ProfilePart, type ProfilePartName } from "../../../features/bots/ProfilePart";

export default function DetailsPart() {
  const { id, part } = useLocalSearchParams<{ id: string; part: ProfilePartName }>();
  return <ProfilePart botId={id} part={part} />;
}
