import { Redirect } from "expo-router";
import { TodayScreen } from "../../features/today/Today";
import { serverChosen } from "../../lib/store";

export default function Today() {
  if (!serverChosen()) return <Redirect href="/settings" />;
  return <TodayScreen />;
}
