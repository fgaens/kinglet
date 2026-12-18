import { Menu, shell, type MenuItemConstructorOptions } from "electron";
import { issuesUrl, repositoryUrl } from "./links.ts";

export const buildMenu = (input: {
  readonly hostItems: MenuItemConstructorOptions[];
  readonly onCheckForUpdates: () => void;
  readonly onOpenSettings: () => void;
}) => {
  const template: Array<MenuItemConstructorOptions> = [
    {
      label: "Kinglet",
      submenu: [
        { role: "about" },
        { label: "Check for Updates…", click: input.onCheckForUpdates },
        { type: "separator" },
        { label: "Settings…", accelerator: "CmdOrCtrl+,", click: input.onOpenSettings },
        { type: "separator" },
        ...input.hostItems,
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        { label: "Kinglet on GitHub", click: () => void shell.openExternal(repositoryUrl) },
        { label: "Report an Issue", click: () => void shell.openExternal(issuesUrl) },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
};
