import {
  GOOGLE_MAPS,
  hoursRow,
  PATHS_WARNING,
  placeFacts,
  placesLoader,
  placesUnread,
  travelText,
  travelTime,
} from "@chitti/core/places.logic";
import type { PlacesBlock, PlacesView, PlaceView, Travel } from "@chitti/core/protocol";
import { MapPin } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useShownTheme } from "../../lib/theme";
import { Sheet } from "../../ui/kit";
import { ChatImage, useNear } from "../files/ChatImage";
import "./places.css";

const load = placesLoader((path) => fetch(path));

function usePlaces(block: PlacesBlock, path: string, near: boolean) {
  const [view, setView] = useState<PlacesView | null>(null);
  useEffect(() => {
    if (!near) return;
    let shown = true;
    load(path).then(
      (loaded) => shown && setView(loaded),
      () => shown && setView(placesUnread(block)),
    );
    return () => {
      shown = false;
    };
  }, [block, path, near]);
  return view;
}

const spot = ({ x, y }: { x: number; y: number }) => ({ left: `${x * 100}%`, top: `${y * 100}%` });

function PlacesMap({ map, names }: { map: NonNullable<PlacesView["map"]>; names: (string | null)[] }) {
  const theme = useShownTheme();
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <div className="pmap">
      <ChatImage
        key={theme}
        src={`${map.path}&theme=${theme}`}
        alt={`Map with ${names.filter(Boolean).join(", ")}`}
        onError={() => setFailed(true)}
      />
      {map.start ? <i className="pme" style={spot(map.start)} aria-hidden="true" /> : null}
      {map.pins.map((pin, i) =>
        pin ? (
          <i key={i} className="ppin" style={spot(pin)} aria-hidden="true">
            {i + 1}
          </i>
        ) : null,
      )}
    </div>
  );
}

function Thumb({ place }: { place: PlaceView | undefined }) {
  const [failed, setFailed] = useState(false);
  const photo = place?.photos[0];
  return (
    <span className="pthumb">
      {photo && !failed ? <ChatImage src={photo.path} alt="" onError={() => setFailed(true)} /> : null}
      {place && (!photo || failed) ? <MapPin className="i s" aria-hidden /> : null}
    </span>
  );
}

const GoogleMaps = () => (
  <span className="gmaps" translate="no">
    {GOOGLE_MAPS}
  </span>
);

function PlaceSheet({ place, travel, onClose }: { place: PlaceView; travel: Travel; onClose: () => void }) {
  const [gone, setGone] = useState<string[]>([]);
  const photos = place.photos.filter((photo) => !gone.includes(photo.path));
  return (
    <Sheet title={place.name ?? "Place"} onClose={onClose}>
      <div className="place">
        {photos.length ? (
          <div className="pphotos" data-sideways>
            {photos.map((photo, i) => (
              <figure key={photo.path}>
                <a href={photo.url ?? place.url} target="_blank" rel="noreferrer noopener">
                  <ChatImage
                    src={photo.path}
                    alt={`${place.name}, photo ${i + 1}, on Google Maps`}
                    onError={() => setGone((paths) => [...paths, photo.path])}
                  />
                </a>
                {photo.by ? (
                  <figcaption>
                    {photo.byUrl ? (
                      <a href={photo.byUrl} target="_blank" rel="noreferrer noopener">
                        {photo.by}
                      </a>
                    ) : (
                      photo.by
                    )}
                  </figcaption>
                ) : null}
              </figure>
            ))}
          </div>
        ) : null}
        <p>{placeFacts(place)}</p>
        {place.minutes === null ? null : (
          <p>
            {travelText(place.minutes, travel)}
            {travel === "walk" || travel === "bike" ? <small>{PATHS_WARNING}</small> : null}
          </p>
        )}
        {place.address ? <p>{place.address}</p> : null}
        <div className="pbtns">
          <a className="cbtn yes" href={place.directions} target="_blank" rel="noreferrer noopener">
            Directions
          </a>
          <a className="cbtn" href={place.url} target="_blank" rel="noreferrer noopener">
            Open in Maps
          </a>
        </div>
        {place.hours?.week.length ? (
          <dl>
            {place.hours.week.map(hoursRow).map(([day, hours]) => (
              <div key={day}>
                <dt>{day}</dt>
                <dd>{hours}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <GoogleMaps />
      </div>
    </Sheet>
  );
}

export function Places({ block, path }: { block: PlacesBlock; path: string }) {
  const root = useRef<HTMLDivElement>(null);
  const view = usePlaces(block, path, useNear(root));
  const [open, setOpen] = useState<string | null>(null);
  const place = view?.places.find(({ id }) => id === open);
  return (
    <div className="places" ref={root} aria-busy={!view}>
      {view ? null : <div className="pmap" />}
      {view?.map ? <PlacesMap map={view.map} names={view.places.map(({ name }) => name)} /> : null}
      <ol>
        {block.places.map((id, i) => {
          const found = view?.places[i];
          if (found && !found.name)
            return (
              <li key={id}>
                <a className="prow" href={found.url} target="_blank" rel="noreferrer noopener">
                  <Thumb place={found} />
                  <span>
                    <b>Place {i + 1}</b>
                    <small>Open in Google Maps</small>
                  </span>
                </a>
              </li>
            );
          return (
            <li key={id}>
              <button type="button" className="prow" disabled={!found} onClick={() => setOpen(id)}>
                <Thumb place={found} />
                <span>
                  <b>{found?.name ?? "\u00a0"}</b>
                  <small>{found ? placeFacts(found) : "\u00a0"}</small>
                </span>
                {found && found.minutes !== null ? (
                  <small>
                    {travelTime(found.minutes)}
                    <span className="sr-only">
                      {" "}
                      {travelText(found.minutes, block.travel).slice(travelTime(found.minutes).length)}
                    </span>
                  </small>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
      <p className="pfoot">
        {view?.note ? <span>{view.note}</span> : null}
        <GoogleMaps />
      </p>
      {place ? <PlaceSheet place={place} travel={block.travel} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
