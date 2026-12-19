import { RegistryProvider } from "@effect/atom-react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { RemoteRoot } from "./components/shell/RemoteRoot.tsx";
import { startAppearance } from "./lib/appearance.ts";
import { launchListener, launchReason } from "./lib/homeScreen.ts";
import { detectListener, makeDeviceApi, prepareListener } from "./rpc/device.ts";
import "./styles.css";

startAppearance();

const root = document.getElementById("root");
if (root) {
  const view = createRoot(root);
  void launchListener({ reason: () => launchReason(), detect: () => prepareListener() }).then(
    (listener) =>
      view.render(
        <StrictMode>
          <RegistryProvider>
            {listener._tag === "administrative" ? (
              <App />
            ) : (
              <RemoteRoot
                initial={listener}
                api={makeDeviceApi()}
                detect={() => detectListener()}
                app={<App />}
              />
            )}
          </RegistryProvider>
        </StrictMode>,
      ),
  );
}
