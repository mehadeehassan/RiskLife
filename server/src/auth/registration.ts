import { readFileSync } from "node:fs";
import type { RequestHandler } from "express";
import { proofCookie, proofPath, verifiedAvatar } from "../modules/uploads/avatar.ts";
import type { AuthSettings } from "../config/env.ts";
import type { createAuth } from "./auth.ts";

// Both src/auth and dist/auth resolve the same data snapshot in the monorepo.
const data = new URL("../../../client/src/data/", import.meta.url);
const groups: string[] = JSON.parse(readFileSync(new URL("blood-groups.json", data), "utf8"));
const areas: { id: string; districtId: string }[] = JSON.parse(
  readFileSync(new URL("upazilas.json", data), "utf8"),
);
const fields = ["name", "email", "password", "bloodGroup", "districtId", "upazilaId", "image"];

export function registration(
  settings: AuthSettings,
  origin: string,
  signUp: ReturnType<typeof createAuth>["api"]["signUpEmail"],
): RequestHandler {
  return async (req, res) => {
    const invalid = (message: string) => res.status(400).json({ message });
    if (req.get("origin") !== origin) return res.status(403).json({ message: "Forbidden" });
    if (!req.body || Object.keys(req.body).some((key) => !fields.includes(key))) {
      return invalid("Unexpected registration fields.");
    }
    const input: Record<string, unknown> = req.body;
    const { name, email, password, bloodGroup, districtId, upazilaId, image } = input;
    if (typeof name !== "string" || !name.trim() || name.length > 100 || /\p{Cc}/u.test(name))
      return invalid("Enter your full name.");
    if (
      typeof email !== "string" ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    )
      return invalid("Enter a valid email address.");
    if (
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 128 ||
      !password.trim()
    )
      return invalid("Use a password of 8 to 128 characters.");
    if (typeof bloodGroup !== "string" || !groups.includes(bloodGroup))
      return invalid("Select a valid blood group.");
    if (
      typeof districtId !== "string" ||
      typeof upazilaId !== "string" ||
      !areas.some((area) => area.districtId === districtId && area.id === upazilaId)
    )
      return invalid("Select an upazila in your district.");
    if (
      image !== undefined &&
      (typeof image !== "string" || !verifiedAvatar(req.get("cookie"), image, settings.secret))
    )
      return invalid("Upload your photo again.");
    const result = await signUp({
      body: {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        bloodGroup,
        districtId,
        upazilaId,
        image,
      },
      headers: new Headers({ origin }),
      asResponse: true,
    });
    if (result.status === 422) {
      const error = (await result.json()) as { code?: string };
      if (error.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL")
        return res.status(422).json({ message: "An account already uses this email." });
    }
    if (result.status === 400) return invalid("Check your email and registration details.");
    if (!result.ok) return res.status(500).json({ message: "Could not create your account." });
    for (const cookie of result.headers.getSetCookie()) res.append("Set-Cookie", cookie);
    if (image) res.clearCookie(proofCookie, { path: proofPath });
    return res.status(201).json({ success: true });
  };
}
