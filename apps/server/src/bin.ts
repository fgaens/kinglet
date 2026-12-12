#!/usr/bin/env node
import { NodeRuntime } from "@effect/platform-node";
import { Layer } from "effect";
import { MainLayer } from "./main.ts";

NodeRuntime.runMain(Layer.launch(MainLayer));
