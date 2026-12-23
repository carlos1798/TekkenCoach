// The shell reports a failed start as the URL fragment, so there is no race with this page loading.
function render() {
  const detail = decodeURIComponent(location.hash.slice(1));
  document.getElementById('loading').hidden = Boolean(detail);
  document.getElementById('failure').hidden = !detail;
  document.getElementById('detail').textContent = detail;
}
addEventListener('hashchange', render);
addEventListener('contextmenu', (event) => event.preventDefault());
const { getCurrentWindow } = window.__TAURI__.window;
document.getElementById('minimize').addEventListener('click', () => getCurrentWindow().minimize());
document.getElementById('maximize').addEventListener('click', () => getCurrentWindow().toggleMaximize());
document.getElementById('close').addEventListener('click', () => getCurrentWindow().close());
document.getElementById('retry').addEventListener('click', () => {
  window.__TAURI__.core.invoke('restart_backend');
});
render();
