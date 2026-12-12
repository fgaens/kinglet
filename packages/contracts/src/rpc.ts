import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { ServerInfo } from "./server.ts";

export class NaiRpcs extends RpcGroup.make(Rpc.make("server.getInfo", { success: ServerInfo })) {}
