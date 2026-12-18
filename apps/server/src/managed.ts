import { NodeRuntime } from "@effect/platform-node";
import { Cause, Exit } from "effect";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { choosePort, readRememberedPort, rememberPort } from "../../desktop/src/port.ts";
import { resolveLoginShellPath } from "../../desktop/src/shellPath.ts";
import { beginAttempt, clearAttempts, recordAttempt } from "../../host/failures.ts";
import {
  lockProfile,
  loopback,
  portFile,
  ProfileBusy,
  selectedProfile,
  verifyProfile,
  type Profile,
} from "../../host/profile.ts";
import { publishHost } from "./hostControl.ts";
import { serve } from "./main.ts";

async function claim(profile: Profile) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      return lockProfile(profile.home, profile);
    } catch (error) {
      if (!(error instanceof ProfileBusy) || Date.now() >= deadline) throw error;
      await delay(1000);
    }
  }
}

async function start(profile: Profile, count: number) {
  const { instance, release } = await claim(profile);
  process.once("exit", release);
  const control = await publishHost(profile, () => process.kill(process.pid, "SIGTERM"));
  const port = await choosePort(loopback, readRememberedPort(portFile()));
  process.env["KINGLET_HOME"] = profile.home;
  process.env["KINGLET_PORT"] = String(port);
  process.env["KINGLET_HOST"] = loopback;
  process.env["KINGLET_WEB_DIST"] = resolve(dirname(process.execPath), "../Resources/web");
  process.env["PATH"] = await resolveLoginShellPath();
  control.progress("Opening database");
  let healthy = false;
  NodeRuntime.runMain(
    serve({ id: profile.id, runMode: "background", instance }, (link) => {
      rememberPort(portFile(), port);
      control.progress("Ready", link);
      setTimeout(() => {
        healthy = true;
        clearAttempts();
      }, 60_000).unref();
    }),
    {
      disableErrorReporting: true,
      teardown: (exit, done) => {
        control.close();
        const clean = Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause);
        if (clean) clearAttempts();
        else if (healthy) recordAttempt(profile.id, 0, "Host stopped unexpectedly");
        else recordAttempt(profile.id, count, "Startup failed");
        done(clean || (!healthy && count >= 3) ? 0 : 1);
      },
    },
  );
}

const profile = selectedProfile();
if (profile) {
  const attempt = beginAttempt(profile.id);
  if (attempt !== null) {
    try {
      verifyProfile(profile);
      await start(profile, attempt);
    } catch (error) {
      let reason: "Profile in use" | "Profile missing or changed" | "Startup failed" =
        error instanceof ProfileBusy ? "Profile in use" : "Startup failed";
      try {
        verifyProfile(profile);
      } catch {
        reason = "Profile missing or changed";
      }
      const retry = reason === "Startup failed" && attempt < 3;
      recordAttempt(profile.id, reason === "Startup failed" ? attempt : 0, reason);
      process.exit(retry ? 1 : 0);
    }
  }
}
