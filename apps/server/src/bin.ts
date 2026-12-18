#!/usr/bin/env node
import { NodeRuntime } from "@effect/platform-node";
import { busyExit, localHome, lockProfile, ProfileBusy, profileAt } from "../../host/profile.ts";
import { takeRunMode } from "./config/runMode.ts";
import { serve } from "./main.ts";

const runMode = takeRunMode();
try {
  process.once("exit", lockProfile(localHome()));
} catch (error) {
  if (!(error instanceof ProfileBusy)) throw error;
  console.error(error.message);
  process.exit(busyExit);
}
NodeRuntime.runMain(
  serve({ id: profileAt(localHome()).id, runMode }, (link) =>
    console.log("Sign in from a browser: " + link),
  ),
);
