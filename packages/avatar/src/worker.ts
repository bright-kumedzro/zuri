/** Web Worker entry: meshes avatars off the main thread. */

import type { AvatarParams } from "./params.ts";
import type { AvatarStyle, BodyMode } from "./head.ts";
import { meshAvatar, transferables } from "./mesh.ts";

interface Job {
  id: number;
  params: AvatarParams;
  quality: number;
  style: AvatarStyle;
  body: BodyMode;
}

self.onmessage = (e: MessageEvent<Job>) => {
  const { id, params, quality, style, body } = e.data;
  try {
    const meshes = meshAvatar(params, quality, style, body);
    (self as unknown as Worker).postMessage({ id, meshes }, transferables(meshes));
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) });
  }
};
