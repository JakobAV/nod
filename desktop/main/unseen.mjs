import { app, dialog, Menu, Notification, shell } from 'electron';

const asked = (args) => args.find((value) => value?.message || value?.title || value?.buttons);

export function stayUnseen() {
  app.dock?.hide();
  if (app.dock) Object.assign(app.dock, { show: async () => {}, bounce: () => -1 });
  Notification.prototype.show = () => {};
  Menu.prototype.popup = () => {};
  shell.openExternal = async (url) => console.log(`Nod would open ${new URL(url).origin}.`);
  shell.openPath = async (path) => (console.log(`Nod would open ${path}.`), '');
  shell.showItemInFolder = (path) => console.log(`Nod would show ${path}.`);
  dialog.showErrorBox = (title, content) => console.error(`Nod would warn: ${title}. ${content}`);
  dialog.showMessageBox = async (...args) => {
    const { message, detail, buttons, cancelId = 0 } = asked(args) ?? {};
    console.log(
      `Nod would ask: ${message} ${detail ?? ''} Answered: ${buttons?.[cancelId] ?? 'OK'}.`,
    );
    return { response: cancelId, checkboxChecked: false };
  };
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' });
  app.on('browser-window-created', (_event, window) => {
    window.setOpacity(0);
    window.setIgnoreMouseEvents(true);
    window.setFocusable(false);
    window.setSkipTaskbar(true);
    window.show = window.showInactive;
    window.focus = () => {};
  });
}
