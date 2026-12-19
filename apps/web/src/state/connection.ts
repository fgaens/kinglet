import { Atom } from "effect/reactivity";
import { noNotice, type ConnectionNotice } from "../lib/connection.ts";

export const connectionNoticeAtom = Atom.make<ConnectionNotice>(noNotice).pipe(Atom.keepAlive);

export const connectionRetryAtom = Atom.make(0).pipe(Atom.keepAlive);
