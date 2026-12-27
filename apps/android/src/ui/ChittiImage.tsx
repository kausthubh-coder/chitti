import { useEffect, useEffectEvent, useState } from "react";
import { Image, type ImageProps } from "react-native";
import { fetchFrom } from "../lib/deviceTransport";
import { enrollmentServer } from "../lib/server";
import { getServer, useClient } from "../lib/store";

type Props = Omit<ImageProps, "source" | "onError"> & { path: string; onError?: () => void };

export function ChittiImage({ path, onError, ...props }: Props) {
  useClient();
  const server = getServer();
  const relative = path.startsWith("/") && !path.startsWith("//");
  const protectedImage = relative && enrollmentServer(server);
  const [image, setImage] = useState<string>();
  const missing = useEffectEvent(() => onError?.());
  useEffect(() => {
    if (!protectedImage) return;
    const request = new AbortController();
    const reader = new FileReader();
    reader.onload = () => {
      if (!request.signal.aborted && typeof reader.result === "string") setImage(reader.result);
    };
    fetchFrom(server, path, { signal: request.signal })
      .then(async (response) => {
        if (response.ok) {
          const blob = await response.blob();
          if (!request.signal.aborted) reader.readAsDataURL(blob);
        } else if (response.status < 500 && !request.signal.aborted) missing();
      })
      .catch(() => {});
    return () => request.abort();
  }, [server, path, protectedImage]);
  const uri = protectedImage ? image : relative ? `${server}${path}` : path;
  return <Image {...props} onError={onError} source={uri ? { uri } : undefined} />;
}
