import { Toast } from '@base-ui/react/toast';

const botToasts = Toast.createToastManager();

export function toast(text: string) {
  botToasts.add({ id: 'bot', description: text, timeout: 2400 });
}

function BotToasts() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((item) => (
    <Toast.Root key={item.id} toast={item} className="bot-toast" role="group">
      <Toast.Description render={<span />} />
    </Toast.Root>
  ));
}

export function Toasts() {
  return (
    <Toast.Provider toastManager={botToasts}>
      <Toast.Portal>
        <Toast.Viewport>
          <BotToasts />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}
