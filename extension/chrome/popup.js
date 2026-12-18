(() => {
  const dot = document.getElementById('dot');
  const statusEl = document.getElementById('status');
  const detailEl = document.getElementById('detail');
  const stopBtn = document.getElementById('stop');
  const toggleBtn = document.getElementById('toggle');

  let current = { connected: false, disconnectedByUser: false, activeTab: null };

  function render(state) {
    current = state;
    dot.className = state.connected ? 'dot on' : 'dot';
    statusEl.textContent = state.connected
      ? 'Connected to Nod'
      : state.disconnectedByUser
        ? 'Disconnected'
        : 'Waiting for Nod Desktop';
    detailEl.textContent = state.activeTab
      ? `Working on ${state.activeTab.host || state.activeTab.url}`
      : state.connected
        ? 'Connected to Nod. Local and private network addresses are always blocked.'
        : 'Open Nod Desktop to reconnect automatically.';
    stopBtn.hidden = !state.activeTab;
    toggleBtn.textContent = state.connected ? 'Disconnect' : 'Reconnect';
  }

  chrome.runtime.sendMessage({ type: 'popup_status' }, (state) => {
    if (state) render(state);
  });

  stopBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'popup_stop' }, () => {
      render({ ...current, activeTab: null });
    });
  });

  toggleBtn.addEventListener('click', () => {
    const type = current.connected ? 'popup_disconnect' : 'popup_reconnect';
    chrome.runtime.sendMessage({ type }, () => {
      chrome.runtime.sendMessage({ type: 'popup_status' }, (state) => {
        if (state) render(state);
      });
    });
  });
})();
