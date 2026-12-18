#!/usr/bin/env node
import { NodeRuntime } from "@effect/platform-node";
import { busyExit, localHome, lockProfile, ProfileBusy } from "../../host/profile.ts";
import { serve } from "./main.ts";

try {
  process.once("exit", lockProfile(localHome()));
} catch (error) {
  if (!(error instanceof ProfileBusy)) throw error;
  console.error(error.message);
  process.exit(busyExit);
}
NodeRuntime.runMain(serve((link) => console.log("Sign in from a browser: " + link)));
