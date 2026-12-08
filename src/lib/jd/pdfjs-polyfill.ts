import "server-only";
import { DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";

Object.defineProperties(globalThis, {
  DOMMatrix: { value: DOMMatrix, configurable: true, writable: true },
  ImageData: { value: ImageData, configurable: true, writable: true },
  Path2D: { value: Path2D, configurable: true, writable: true },
});
