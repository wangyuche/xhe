import { Application } from 'pixi.js';
import { t } from '../i18n';
import { bindPauseTicker, setPaused } from './pause';
import { targetResolution } from './resolution';

/**
 * PX-RES-08: a DPR change (window moved to another screen, browser zoom) does not change the renderer resolution by itself.
 * Listen to the `(resolution: <current>dppx)` media query (re-subscribed for each new value) and to window resize (some
 * engines skip the media query event on zoom), and resize the renderer at the new resolution
 * (renderer `resize` → SceneManager → scene.layout, PX-RES-03).
 */
function watchResolution(app: Application): void {
  let mq: MediaQueryList | undefined;
  const apply = (): void => {
    const r = targetResolution();
    if (r !== app.renderer.resolution) app.renderer.resize(window.innerWidth, window.innerHeight, r);
  };
  const onChange = (): void => {
    subscribe();
    apply();
  };
  function subscribe(): void {
    mq?.removeEventListener('change', onChange);
    mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    mq.addEventListener('change', onChange);
  }
  subscribe();
  window.addEventListener('resize', apply);
}

/** 全站唯一的 Application(PX-LIFE-02)。 */
export async function createApp(host: HTMLElement): Promise<Application> {
  const app = new Application();
  await app.init({
    resizeTo: window,
    background: 0x101418,
    resolution: targetResolution(), // PX-RES-08: min(DPR, 3)
    autoDensity: true,
    antialias: true,
    preference: 'webgl', // 測試與量測結果一致(draw call 計數包的是 WebGL)
  });
  host.appendChild(app.canvas);
  watchResolution(app);

  // PX-PERF-05:分頁到背景就暫停
  document.addEventListener('visibilitychange', () => setPaused('hidden', document.visibilityState === 'hidden'));
  setPaused('hidden', document.visibilityState === 'hidden'); // 在背景分頁開機也要先暫停
  bindPauseTicker(app.ticker);

  // PX-LIFE-03:context lost 不能變白畫面
  app.canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    showError(t('error.contextLost'));
  });
  return app;
}

export function showError(message: string): void {
  document.getElementById('loading')!.hidden = true;
  document.getElementById('error-msg')!.textContent = message;
  const btn = document.getElementById('error-reload') as HTMLButtonElement;
  btn.textContent = t('common.reload');
  btn.onclick = () => location.reload();
  document.getElementById('error')!.hidden = false;
}
