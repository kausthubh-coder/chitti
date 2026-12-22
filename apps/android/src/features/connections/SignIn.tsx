import { type AccountRow, accountTitle, HEALTH_LABEL } from "@chitti/core/connections.logic";
import type { ConnectResult } from "@chitti/core/protocol";
import { useRef, useState } from "react";
import { Linking, View } from "react-native";
import { Help, Row, type RowLook, Small, TextButton } from "../../ui/rows";
import { addAccount, openSignIn } from "./connectionsApi";

export const SIGN_IN_NOTICE =
  "Cancel stops waiting here. The browser can still finish signing in, and any access you gave stays.";

export function useSignIn() {
  const attempt = useRef(0);
  const [opening, setOpening] = useState(false);
  const cancel = () => {
    attempt.current++;
    setOpening(false);
  };
  const open = async <R extends { url?: string; error?: string }>(start: () => Promise<R>) => {
    const mine = ++attempt.current;
    setOpening(true);
    const result = await openSignIn(start(), () => attempt.current === mine);
    if (attempt.current !== mine) return;
    setOpening(false);
    return result;
  };
  return { opening, open, cancel };
}

export const PageAgain = ({ url }: { url: string }) => (
  <View style={{ paddingHorizontal: 16, paddingBottom: 14, gap: 4 }}>
    <TextButton title="Open the sign-in page again" onPress={() => Linking.openURL(url)} />
  </View>
);

export function SignInRow({
  name,
  start,
  main = false,
  label = "Sign in",
  ...look
}: RowLook & {
  name: string;
  start: () => Promise<ConnectResult>;
  main?: boolean;
  label?: string;
}) {
  const { opening, open, cancel } = useSignIn();
  const [result, setResult] = useState<ConnectResult>();
  const waiting = opening || Boolean(result?.url);
  const act = async () => {
    setResult(undefined);
    if (waiting) return cancel();
    const next = await open(start);
    if (next) setResult(next);
  };
  const failed = result && !result.url && !result.connected ? (result.error ?? "That didn't work. Try again.") : null;
  return (
    <>
      <Row
        {...look}
        sub={waiting ? `Finish signing in to ${name} in your browser.` : look.sub}
        bad={waiting ? undefined : (failed ?? look.bad)}
        end={<Small main={main && !waiting} title={waiting ? "Cancel" : label} onPress={act} />}
      />
      {result?.url ? (
        <>
          <PageAgain url={result.url} />
          <View style={{ marginTop: -14, paddingBottom: 14 }}>
            <Help>{SIGN_IN_NOTICE}</Help>
          </View>
        </>
      ) : null}
    </>
  );
}

export function BrokenAccount({ row, main }: { row: AccountRow; main?: boolean }) {
  const { app, account } = row;
  return (
    <SignInRow
      key={account.health}
      brand={app.key}
      fetchLogo
      title={accountTitle(row)}
      bad={account.problem ?? HEALTH_LABEL[account.health]}
      name={app.name}
      main={main}
      start={() => addAccount({ app: app.key, reconnect: account.name })}
    />
  );
}
