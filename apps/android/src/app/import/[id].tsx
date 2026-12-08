import {
  canUndoMemoryImport,
  type ImportGroup,
  type ImportRow,
  importPreview,
  importSummary,
} from "@chitti/core/memory.logic";
import {
  type AppState,
  MEMORY_IMPORT_BYTES,
  type MemoryImportDraft,
  type MemoryImportSaved,
  type MemoryImportSource,
} from "@chitti/core/protocol";
import { File } from "expo-file-system";
import { router, useLocalSearchParams } from "expo-router";
import { Check, ClipboardPaste, FileText, Lock, MessageSquareText, Undo2, X } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Clipboard, Pressable, TextInput, View } from "react-native";
import { getClient, useChitti, useNow } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, Divider, T } from "../../ui/kit";
import { Page } from "../../ui/Page";

type Kind = MemoryImportSource["kind"];

const ASSISTANT_PROMPT = "List everything you remember about me, one fact per line.";
const QUIET = "If something's wrong later, tell the bot.";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const kb = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${Math.ceil(bytes / 1024)} KB`);
const openMemory = () => router.navigate("/memory");

function useScopeColor() {
  const { c } = useTheme();
  return (color: string | null) => (color ? c[color as keyof typeof c] : c.ink3);
}

function Dot({ color }: { color: string }) {
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />;
}

function Rows({ rows, color }: { rows: ImportRow[]; color?: string }) {
  const { c } = useTheme();
  return (
    <View>
      {rows.map((row, index) => (
        <View key={row.key}>
          {index ? <Divider /> : null}
          <View style={{ flexDirection: "row", gap: 10, paddingVertical: 12 }}>
            {color ? (
              <View style={{ marginTop: 8 }}>
                <Dot color={color} />
              </View>
            ) : null}
            <View style={{ flex: 1, gap: 2 }}>
              <T>{row.text}</T>
              {row.notes.length ? (
                <T v="meta" color={c.ink3}>
                  {row.notes.join(" · ")}
                </T>
              ) : null}
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

function Heading({ children, count, color }: { children: string; count: number; color?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {color ? <Dot color={color} /> : null}
      <T v="label">{children}</T>
      <T color={c.ink3}>{count}</T>
    </View>
  );
}

function Group({ group }: { group: ImportGroup }) {
  const scopeColor = useScopeColor();
  const color = scopeColor(group.color);
  return (
    <View style={{ gap: 4 }}>
      <Heading count={group.rows.length} color={color}>
        {group.name}
      </Heading>
      <Rows rows={group.rows} color={color} />
    </View>
  );
}

function Foot({ error, children }: { error: string | null; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 12 }}>
      {error ? (
        <T v="meta" color={c.need}>
          {error}
        </T>
      ) : null}
      <T v="meta" color={c.ink3}>
        {QUIET}
      </T>
      <View style={{ flexDirection: "row", gap: 8 }}>{children}</View>
    </View>
  );
}

function SourceOption({
  on,
  icon,
  title,
  line,
  onPress,
  children,
}: {
  on: boolean;
  icon: ReactNode;
  title: string;
  line: string;
  onPress: () => void;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <View style={{ borderRadius: 18, borderWidth: on ? 1.5 : 0, borderColor: c.ink, padding: on ? 12.5 : 14, gap: 12 }}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        style={{ flexDirection: "row", gap: 14 }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 11,
            backgroundColor: c.bubble,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {icon}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <T v="label">{title}</T>
          <T v="meta" color={c.ink3}>
            {line}
          </T>
        </View>
      </Pressable>
      {on ? children : null}
    </View>
  );
}

function PickSource() {
  const { c } = useTheme();
  const [kind, setKind] = useState<Kind>("assistant");
  const [text, setText] = useState("");
  const [file, setFile] = useState<{ name: string | null; size: number; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const body = kind === "file" ? (file?.text ?? "") : text;
  const label =
    kind === "file"
      ? file?.name
        ? `Read ${file.name}`
        : "Read the file"
      : kind === "assistant"
        ? "Read its answer"
        : "Read pasted text";
  const iconColor = c.ink2;
  const input = (placeholder: string, accessibilityLabel: string) => (
    <TextInput
      value={text}
      onChangeText={setText}
      multiline
      placeholder={placeholder}
      placeholderTextColor={c.ink3}
      accessibilityLabel={accessibilityLabel}
      style={[
        TYPE.body,
        {
          minHeight: 140,
          maxHeight: 260,
          textAlignVertical: "top",
          color: c.ink,
          backgroundColor: c.sunken,
          borderRadius: 14,
          padding: 12,
        },
      ]}
    />
  );

  const choose = async () => {
    setError(null);
    try {
      const picked = await File.pickFileAsync();
      if (picked.canceled) return;
      const chosen = picked.result;
      if ((chosen.size ?? 0) > MEMORY_IMPORT_BYTES) {
        setError("Choose a file up to 1 MB.");
        return;
      }
      const named = /\.(?:md|markdown|txt|text)$/i.test(chosen.name) ? chosen.name : null;
      if (!named && !chosen.type.startsWith("text/")) {
        setError("Choose a Markdown or text file.");
        return;
      }
      setFile({ name: named, size: chosen.size ?? 0, text: await chosen.text() });
    } catch {
      setError("Couldn't open that file.");
    }
  };

  const read = async () => {
    if (!body.trim() || busy) return;
    setBusy(true);
    setError(null);
    const receipt = await getClient().send({
      type: "memory.import.read",
      kind,
      text: body,
      ...(kind === "file" && file?.name ? { name: file.name } : {}),
    });
    setBusy(false);
    if (!receipt.ok) {
      setError(receipt.error);
      return;
    }
    if (receipt.memoryImport?.status === "draft")
      router.replace({ pathname: "/import/[id]", params: { id: receipt.memoryImport.importId } });
  };

  return (
    <Page title="Import facts" lead="Chitti reads it and shows you every fact before anything is saved.">
      <View style={{ gap: 6 }}>
        <SourceOption
          on={kind === "assistant"}
          icon={<MessageSquareText size={18} color={iconColor} strokeWidth={1.75} />}
          title="From another assistant"
          line="Ask it to list what it remembers about you, then paste its answer here."
          onPress={() => setKind("assistant")}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <T v="meta" color={c.ink2} style={{ flex: 1 }}>
              "{ASSISTANT_PROMPT}"
            </T>
            <Button
              small
              quiet
              title={copied ? "Copied" : "Copy"}
              onPress={() => {
                Clipboard.setString(ASSISTANT_PROMPT);
                setCopied(true);
              }}
            />
          </View>
          {input("Paste its answer", "The other assistant's answer")}
        </SourceOption>
        <SourceOption
          on={kind === "file"}
          icon={<FileText size={18} color={iconColor} strokeWidth={1.75} />}
          title="A notes file"
          line="Markdown or text, up to 1 MB."
          onPress={() => setKind("file")}
        >
          {file ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingLeft: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: c.line2,
              }}
            >
              <FileText size={16} color={c.ink2} strokeWidth={1.75} />
              <T v="label" style={{ flex: 1, fontSize: 15 }} lines={1}>
                {file.name ?? "Notes file"} · {kb(file.size)}
              </T>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Remove file"
                onPress={() => setFile(null)}
                style={{ padding: 12 }}
              >
                <X size={16} color={c.ink3} strokeWidth={1.75} />
              </Pressable>
            </View>
          ) : (
            <Button title="Choose a file" onPress={choose} style={{ alignSelf: "flex-start" }} />
          )}
        </SourceOption>
        <SourceOption
          on={kind === "text"}
          icon={<ClipboardPaste size={18} color={iconColor} strokeWidth={1.75} />}
          title="Paste text"
          line="An email, a doc, a list. Anything with facts in it."
          onPress={() => setKind("text")}
        >
          {input("Paste anything with facts about you", "Text to import")}
        </SourceOption>
      </View>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Lock size={15} color={c.ink3} strokeWidth={1.75} style={{ marginTop: 2 }} />
        <T v="meta" color={c.ink3} style={{ flex: 1 }}>
          Codes, passwords and card numbers are left out. Facts go to Everyone or to the bot they're about.
        </T>
      </View>
      {error ? (
        <T v="meta" color={c.need}>
          {error}
        </T>
      ) : null}
      <Button primary tall title={busy ? "Reading…" : label} disabled={!body.trim() || busy} onPress={read} />
    </Page>
  );
}

function Preview({ state, draft }: { state: AppState; draft: MemoryImportDraft }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = importPreview(state, draft);
  const save = async () => {
    setBusy(true);
    setError(null);
    const receipt = await getClient().send({ type: "memory.import.commit", importId: draft.id });
    setBusy(false);
    if (!receipt.ok) setError(receipt.error);
  };
  return (
    <Page
      title={
        preview.saving
          ? `${plural(preview.saving, "fact")} from ${draft.source.name}`
          : `Nothing new in ${draft.source.name}`
      }
      lead="Nothing is saved yet. Finish here or on the laptop."
    >
      {preview.groups.map((group) => (
        <Group key={group.scope} group={group} />
      ))}
      {preview.leftOut.length ? (
        <View style={{ gap: 4 }}>
          <Heading count={preview.leftOut.length}>Left out</Heading>
          <Rows rows={preview.leftOut} />
        </View>
      ) : null}
      <Foot error={error}>
        {preview.saving ? (
          <Button
            primary
            tall
            style={{ flex: 1 }}
            title={busy ? "Saving…" : `Save ${plural(preview.saving, "fact")}`}
            disabled={busy}
            onPress={save}
          />
        ) : (
          <Button tall style={{ flex: 1 }} title="Back to Memory" onPress={openMemory} />
        )}
      </Foot>
    </Page>
  );
}

function Saved({
  state,
  saved,
  onUndone,
}: {
  state: AppState;
  saved: MemoryImportSaved;
  onUndone: (name: string | null) => void;
}) {
  const { c } = useTheme();
  const scopeColor = useScopeColor();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summary = importSummary(state, saved);
  const undo = async () => {
    setBusy(true);
    setError(null);
    onUndone(saved.source.name);
    const receipt = await getClient().send({ type: "memory.import.undo", importId: saved.id });
    setBusy(false);
    if (receipt.ok) return;
    onUndone(null);
    setError(receipt.error);
  };
  return (
    <Page
      title={summary.saved ? `Saved ${plural(summary.saved, "fact")}` : "Nothing was saved"}
      lead={
        summary.saved
          ? `Each one says "imported from ${saved.source.name}". Bots see them on their next message.`
          : "Everything in it was left out."
      }
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 14,
          backgroundColor: `${c.ok}29`,
          alignItems: "center",
          justifyContent: "center",
          marginTop: -12,
        }}
      >
        <Check size={22} color={c.ok} strokeWidth={2} />
      </View>
      {summary.scopes.length ? (
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", gap: 3, height: 8 }}>
            {summary.scopes.map((scope) => (
              <View
                key={scope.scope}
                style={{ flexGrow: scope.count, borderRadius: 4, backgroundColor: scopeColor(scope.color) }}
              />
            ))}
          </View>
          {summary.scopes.map((scope, index) => (
            <View key={scope.scope}>
              {index ? <Divider /> : null}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11 }}>
                <Dot color={scopeColor(scope.color)} />
                <T style={{ flex: 1 }}>{scope.name}</T>
                <T v="label">{scope.count}</T>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {summary.replaced.length ? (
        <View style={{ gap: 4 }}>
          <Heading count={summary.replaced.length}>Replaced</Heading>
          <Rows rows={summary.replaced} />
        </View>
      ) : null}
      {summary.leftOut.length ? (
        <View style={{ gap: 4 }}>
          <Heading count={summary.leftOut.length}>Not saved</Heading>
          <Rows rows={summary.leftOut} />
        </View>
      ) : null}
      <Foot error={error}>
        {canUndoMemoryImport(state, saved, now) ? (
          <Button
            tall
            title={busy ? "Undoing…" : "Undo import"}
            icon={<Undo2 size={16} color={c.ink} strokeWidth={1.75} />}
            disabled={busy}
            onPress={undo}
          />
        ) : null}
        <Button primary tall style={{ flex: 1 }} title="Open Memory" onPress={openMemory} />
      </Foot>
    </Page>
  );
}

export default function MemoryImport() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useChitti();
  const [undone, setUndone] = useState<string | null>(null);
  if (id === "new") return <PickSource />;
  const entry = state.imports?.[id];
  if (entry?.status === "draft") return <Preview state={state} draft={entry} />;
  if (entry?.status === "saved") return <Saved state={state} saved={entry} onUndone={setUndone} />;
  return (
    <Page
      title={undone ? "Import undone" : "This import is gone"}
      lead={
        undone
          ? `Nothing from ${undone} is in memory now.`
          : "It was undone, or it sat for three days and expired. Start a new one from Memory."
      }
    >
      <Button primary tall title="Open Memory" onPress={openMemory} />
    </Page>
  );
}
