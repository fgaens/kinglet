#!/usr/bin/env node
import { NodeRuntime } from "@effect/platform-node";
import { busyExit, localHome, lockProfile, ProfileBusy, profileAt } from "../../host/profile.ts";
import { takeRunMode } from "./config/runMode.ts";
import { serve } from "./main.ts";

const runMode = takeRunMode();
function claim() {
  try {
    return lockProfile(localHome());
  } catch (error) {
    if (!(error instanceof ProfileBusy)) throw error;
    console.error(error.message);
    process.exit(busyExit);
  }
}
const { instance, release } = claim();
process.once("exit", release);
NodeRuntime.runMain(
  serve({ id: profileAt(localHome()).id, runMode, instance }, (link) =>
    console.log("Sign in from a browser: " + link),
  ),
);
