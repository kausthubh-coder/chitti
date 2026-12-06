import { useEffect, useState } from "react";
import { Image, type ImageProps } from "react-native";
import { fetchFrom } from "../lib/deviceTransport";
import { enrollmentServer } from "../lib/server";
import { getServer, useClient } from "../lib/store";

type Props = Omit<ImageProps, "source"> & { path: string };

export function ChittiImage({ path, ...props }: Props) {
  useClient();
  const server = getServer();
  const relative = path.startsWith("/") && !path.startsWith("//");
  const protectedImage = relative && enrollmentServer(server);
  const [image, setImage] = useState<string>();
  useEffect(() => {
    if (!protectedImage) return;
    const request = new AbortController();
    const reader = new FileReader();
    reader.onload = () => {
      if (!request.signal.aborted && typeof reader.result === "string") setImage(reader.result);
    };
    fetchFrom(server, path, { signal: request.signal })
      .then((response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (!blob) return;
        if (!request.signal.aborted) reader.readAsDataURL(blob);
      })
      .catch(() => {});
    return () => request.abort();
  }, [server, path, protectedImage]);
  const uri = protectedImage ? image : relative ? `${server}${path}` : path;
  return <Image {...props} source={uri ? { uri } : undefined} />;
}
