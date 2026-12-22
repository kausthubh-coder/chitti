import {
  GOOGLE_MAPS,
  hoursRow,
  PATHS_WARNING,
  placeFacts,
  placesLoader,
  placesUnread,
  travelText,
  travelTime,
  whileShown,
} from "@chitti/core/places.logic";
import type { PlacesBlock, PlacesView, PlaceView, Travel } from "@chitti/core/protocol";
import { MapPin } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Image, Linking, Pressable, ScrollView, View } from "react-native";
import { feel } from "../../lib/haptics";
import { fetchChitti } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { ModalSheet } from "../../ui/Sheet";
import { CardButton } from "../chat/cardParts";

const TEXT = { fontSize: 15, lineHeight: 21 };
const PIN = 24;
const START = 15;

const loadPlaces = placesLoader(fetchChitti);
const loadPicture = whileShown(async (path) => {
  const response = await fetchChitti(path);
  if (!response.ok) throw new Error(`picture ${response.status}`);
  const blob = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
});

function usePicture(path: string | undefined) {
  const [picture, setPicture] = useState<{ path: string; uri: string | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let shown = true;
    loadPicture(path).then(
      (uri) => shown && setPicture({ path, uri }),
      () => shown && setPicture({ path, uri: null }),
    );
    return () => {
      shown = false;
    };
  }, [path]);
  const loaded = path && picture?.path === path ? picture : null;
  return { uri: loaded?.uri ?? undefined, failed: loaded?.uri === null };
}

const open = (url: string) => {
  feel.toggle();
  void Linking.openURL(url);
};

const spot = ({ x, y }: { x: number; y: number }, size: number) => ({
  position: "absolute" as const,
  left: `${x * 100}%` as const,
  top: `${y * 100}%` as const,
  width: size,
  height: size,
  marginLeft: -size / 2,
  marginTop: -size / 2,
  borderRadius: size / 2,
  borderWidth: 2,
  borderColor: "#fff",
});

function PlacesMap({ map, names }: { map: PlacesView["map"]; names: (string | null)[] }) {
  const { c, dark } = useTheme();
  const { uri, failed } = usePicture(map ? `${map.path}&theme=${dark ? "dark" : "light"}` : undefined);
  if (failed) return null;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Map with ${names.filter(Boolean).join(", ")}`}
      style={{ aspectRatio: 20 / 7, overflow: "hidden", backgroundColor: c.sunken }}
    >
      {uri ? <Image source={{ uri }} style={{ width: "100%", height: "100%" }} /> : null}
      {map?.start ? <View style={[spot(map.start, START), { backgroundColor: "#2f7cf6" }]} /> : null}
      {map?.pins.map((pin, i) =>
        pin ? (
          <View
            key={i}
            style={[spot(pin, PIN), { alignItems: "center", justifyContent: "center", backgroundColor: "#0d0d0d" }]}
          >
            <T color="#fff" style={{ fontFamily: FONTS.semibold, fontSize: 11.5, lineHeight: 14 }}>
              {i + 1}
            </T>
          </View>
        ) : null,
      )}
    </View>
  );
}

function Thumb({ place }: { place: PlaceView | undefined }) {
  const { c } = useTheme();
  const { uri, failed } = usePicture(place?.photos[0]?.path);
  return (
    <View
      style={{
        width: 42,
        height: 42,
        borderRadius: 10,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: c.sunken,
      }}
    >
      {uri ? <Image source={{ uri }} style={{ width: "100%", height: "100%" }} /> : null}
      {place && (failed || !place.photos.length) ? <MapPin size={16} color={c.ink3} strokeWidth={1.75} /> : null}
    </View>
  );
}

function GoogleMaps() {
  const { dark } = useTheme();
  return (
    <T
      color={dark ? "#fff" : "#5e5e5e"}
      lines={1}
      style={{ fontFamily: "sans-serif", fontSize: 12, lineHeight: 16, letterSpacing: 0 }}
    >
      {GOOGLE_MAPS}
    </T>
  );
}

function Photo({ photo, place }: { photo: PlaceView["photos"][number]; place: PlaceView }) {
  const { c } = useTheme();
  const { uri, failed } = usePicture(photo.path);
  const { by, byUrl } = photo;
  if (failed) return null;
  return (
    <View style={{ width: 264, gap: 4 }}>
      <Pressable
        onPress={() => open(photo.url ?? place.url)}
        accessibilityRole="link"
        accessibilityLabel={`Photo of ${place.name}, on Google Maps`}
        style={{ height: 198, borderRadius: 14, overflow: "hidden", backgroundColor: c.sunken }}
      >
        {uri ? <Image source={{ uri }} style={{ width: "100%", height: "100%" }} /> : null}
      </Pressable>
      {by ? (
        <T v="meta" color={c.ink3} lines={1} {...(byUrl ? { role: "link", onPress: () => open(byUrl) } : {})}>
          {by}
        </T>
      ) : null}
    </View>
  );
}

function PlaceSheet({ place, travel, onClose }: { place: PlaceView; travel: Travel; onClose: () => void }) {
  const { c } = useTheme();
  return (
    <ModalSheet title={place.name ?? "Place"} onClose={onClose}>
      <View style={{ gap: 8 }}>
        {place.photos.length ? (
          <ScrollView
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator={false}
            style={{ marginHorizontal: -16, marginBottom: 6 }}
            contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}
          >
            {place.photos.map((photo) => (
              <Photo key={photo.path} photo={photo} place={place} />
            ))}
          </ScrollView>
        ) : null}
        <T style={TEXT}>{placeFacts(place)}</T>
        {place.minutes === null ? null : (
          <View>
            <T style={TEXT}>{travelText(place.minutes, travel)}</T>
            {travel === "walk" || travel === "bike" ? (
              <T v="meta" color={c.ink3}>
                {PATHS_WARNING}
              </T>
            ) : null}
          </View>
        )}
        {place.address ? <T style={TEXT}>{place.address}</T> : null}
        <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
          <CardButton title="Directions" yes onPress={() => void Linking.openURL(place.directions)} />
          <CardButton title="Open in Maps" onPress={() => void Linking.openURL(place.url)} />
        </View>
        {place.hours?.week.length ? (
          <View style={{ gap: 6, marginTop: 10 }}>
            {place.hours.week.map(hoursRow).map(([day, hours]) => (
              <View key={day} accessible style={{ flexDirection: "row", justifyContent: "space-between", gap: 16 }}>
                <T color={c.ink2} style={TEXT}>
                  {day}
                </T>
                <T style={[TEXT, { flexShrink: 1, textAlign: "right", fontVariant: ["tabular-nums"] }]}>{hours}</T>
              </View>
            ))}
          </View>
        ) : null}
        <View style={{ marginTop: 8 }}>
          <GoogleMaps />
        </View>
      </View>
    </ModalSheet>
  );
}

function Row({ line, onPress, link, children }: RowProps) {
  const { c } = useTheme();
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={link ? "link" : "button"}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 11,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderTopWidth: line ? 1 : 0,
        borderTopColor: c.line,
        backgroundColor: pressed ? c.bubble2 : "transparent",
      })}
    >
      {children}
    </Pressable>
  );
}
type RowProps = { line: boolean; onPress?: () => void; link?: boolean; children: ReactNode };

export function Places({ block, path, top, bottom }: PlacesProps) {
  const { c } = useTheme();
  const [view, setView] = useState<PlacesView | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  useEffect(() => {
    let shown = true;
    loadPlaces(path).then(
      (loaded) => shown && setView(loaded),
      () => shown && setView(placesUnread(block)),
    );
    return () => {
      shown = false;
    };
  }, [block, path]);
  const place = view?.places.find(({ id }) => id === opened);
  const small = { fontSize: 13.5, lineHeight: 19, fontVariant: ["tabular-nums" as const] };
  const mapped = !view || view.map !== null;
  return (
    <View
      style={{
        marginHorizontal: -14,
        marginTop: top ? -14 : 0,
        marginBottom: bottom ? -14 : 0,
        borderTopLeftRadius: top ? 17 : 0,
        borderTopRightRadius: top ? 17 : 0,
        borderBottomLeftRadius: bottom ? 17 : 0,
        borderBottomRightRadius: bottom ? 17 : 0,
        overflow: "hidden",
      }}
    >
      {mapped ? <PlacesMap map={view?.map ?? null} names={view?.places.map(({ name }) => name) ?? []} /> : null}
      {block.places.map((id, i) => {
        const found = view?.places[i];
        const unread = found && !found.name;
        const facts = unread ? "Open in Google Maps" : found ? placeFacts(found) : " ";
        return (
          <Row
            key={id}
            line={i > 0 || mapped}
            link={unread}
            onPress={
              found
                ? () => {
                    if (unread) return open(found.url);
                    feel.toggle();
                    setOpened(id);
                  }
                : undefined
            }
          >
            <Thumb place={found} />
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 20 }}>
                {unread ? `Place ${i + 1}` : (found?.name ?? " ")}
              </T>
              {facts ? (
                <T color={c.ink2} style={small}>
                  {facts}
                </T>
              ) : null}
            </View>
            {found && found.minutes !== null ? (
              <View accessible accessibilityLabel={travelText(found.minutes, block.travel)}>
                <T color={c.ink2} style={small}>
                  {travelTime(found.minutes)}
                </T>
              </View>
            ) : null}
          </Row>
        );
      })}
      <View style={{ gap: 4, paddingHorizontal: 14, paddingTop: 2, paddingBottom: 11 }}>
        {view?.note ? (
          <T v="meta" color={c.ink3}>
            {view.note}
          </T>
        ) : null}
        <GoogleMaps />
      </View>
      {place ? <PlaceSheet place={place} travel={block.travel} onClose={() => setOpened(null)} /> : null}
    </View>
  );
}
type PlacesProps = { block: PlacesBlock; path: string; top: boolean; bottom: boolean };
