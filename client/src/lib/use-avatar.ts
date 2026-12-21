"use client";

import { useEffect, useRef, useState } from "react";

export function useAvatar() {
  const [photo, setPhoto] = useState<File>();
  const [preview, setPreview] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const uploaded = useRef<{ url: string; until: number } | null>(null);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  function changePhoto(file?: File) {
    if (fileInput.current) fileInput.current.value = "";
    uploaded.current = null;
    const invalid =
      file &&
      (!["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
        !file.size ||
        file.size > 2 * 1024 * 1024);
    if (invalid) file = undefined;
    setPreview(file ? URL.createObjectURL(file) : "");
    setPhoto(file);
    return invalid ? "Choose a JPEG, PNG or WebP photo up to 2 MiB." : "";
  }

  async function upload(token?: string) {
    if (!photo) return { url: undefined };
    if (uploaded.current && uploaded.current.until > Date.now())
      return { url: uploaded.current.url };
    const body = new FormData();
    body.set("image", photo);
    const response = await fetch("/api/uploads/avatar", {
      method: "POST",
      body,
      headers: token ? { Authorization: "Bearer " + token } : undefined,
    });
    if (!response.ok)
      return {
        status: response.status,
        error:
          response.status === 429
            ? "Too many uploads. Wait a minute before retrying."
            : "Photo upload failed. Check the image or remove it to continue.",
      };
    const { url } = await response.json();
    if (typeof url !== "string") return { error: "Could not upload your photo." };
    uploaded.current = { url, until: Date.now() + 9 * 60 * 1000 };
    return { url };
  }

  return {
    photo,
    preview,
    fileInput,
    changePhoto,
    upload,
    invalidate: () => {
      uploaded.current = null;
    },
  };
}
