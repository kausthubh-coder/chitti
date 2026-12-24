import { botName } from "@chitti/core/bots.logic";
import { fileType } from "@chitti/core/files.logic";
import type { BotRow } from "@chitti/core/state.logic";
import { useState } from "react";
import { Image, View } from "react-native";
import { useUpload } from "../features/chat/uploads";
import { Badge, KIND_ICON, kindColor } from "../features/files/FileCards";
import { giveShared, lastShared } from "../features/share/share";
import { fileNames, type Shared, sharedText } from "../features/share/share.logic";
import { useOrderedBots } from "../lib/bots";
import { backToChat } from "../lib/openChat";
import { useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { T } from "../ui/kit";
import { ActRow, Group } from "../ui/rows";
import { Sheet } from "../ui/Sheet";

const SHOWN = 4;
const SIDE = 60;

function SharedFile({ file: { uri, name, image } }: { file: Shared["files"][number] }) {
  const { c } = useTheme();
  const box = { width: SIDE, height: SIDE, borderRadius: 12, backgroundColor: c.bubble } as const;
  if (image) return <Image source={{ uri }} style={box} accessibilityLabel={name} />;
  const kind = fileType(name)?.kind ?? "text";
  return (
    <View style={[box, { alignItems: "center", justifyContent: "center" }]} accessibilityLabel={name}>
      <Badge icon={KIND_ICON[kind]} color={kindColor(kind, c)} size={34} />
    </View>
  );
}

function SharedThings({ shared }: { shared: Shared }) {
  const { c } = useTheme();
  const { files } = shared;
  const text = sharedText(shared);
  return (
    <View style={{ gap: 10, paddingHorizontal: 4 }}>
      {files.length ? (
        <>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {files.slice(0, SHOWN).map((file) => (
              <SharedFile key={file.uri} file={file} />
            ))}
          </View>
          <T v="label" lines={2}>
            {fileNames(files)}
          </T>
        </>
      ) : null}
      {text ? (
        <T color={c.ink2} lines={3}>
          {text}
        </T>
      ) : null}
    </View>
  );
}

function BotChoice({ row, shared }: { row: BotRow; shared: Shared }) {
  const { bot } = row.state;
  const { note, busy } = useUpload(bot.id);
  return (
    <ActRow
      bot={row.state}
      title={botName(bot)}
      sub={busy ? note : undefined}
      disabled={busy}
      onAct={() => {
        giveShared(bot, shared);
        backToChat(bot.id);
      }}
    />
  );
}

export default function Share() {
  const [shared] = useState(lastShared);
  const { state } = useChitti();
  const bots = useOrderedBots(state);
  return (
    <Sheet title="Send to">
      {shared ? (
        <>
          <SharedThings shared={shared} />
          <Group>
            {bots.map((row) => (
              <BotChoice key={row.id} row={row} shared={shared} />
            ))}
          </Group>
        </>
      ) : (
        <T>Nothing came through. Share it again.</T>
      )}
    </Sheet>
  );
}
