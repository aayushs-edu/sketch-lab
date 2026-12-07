// OpenCV.js is about 10 MB, so it is loaded only when a photo is uploaded, never with the page.
// The npm build is the official opencv.js from docs.opencv.org (4.12.0). It is loaded as a classic script
// (it sets window.cv) rather than imported: the bundler's CommonJS interop hands back the module as a
// promise-like object, and awaiting it never finishes.
import opencvUrl from "@techstark/opencv-js/dist/opencv.js?url";

export type Cv = typeof import("@techstark/opencv-js");

let loading: Promise<Cv> | null = null;

export function loadCv(): Promise<Cv> {
  loading ??= new Promise<Cv>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = opencvUrl;
    script.async = true;
    script.onerror = () => reject(new Error("Could not download the image-processing library. Check your connection and try again."));
    script.onload = () => {
      const cv = (window as unknown as { cv: Cv & { then?: (cb: () => void) => void } }).cv;
      // an Emscripten "thenable", usable once its wasm runtime starts; it must lose `then` before a promise
      // resolves to it, or the promise would keep calling `then`
      const ready = () => {
        delete cv.then;
        resolve(cv);
      };
      if (typeof cv.then === "function") cv.then(ready);
      else ready();
    };
    document.head.appendChild(script);
  });
  loading.catch(() => (loading = null)); // a failed download can be retried
  return loading;
}
