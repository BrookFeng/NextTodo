import { Want } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { Bridge } from '../bridge/Bridge';
import { rendererGone } from '../bridge/Safety';
import { ORIGIN, servePages } from '../shell/Pages';
import { Shell } from '../shell/Shell';

/** Opens what the page goes to that is not the app's in the browser: the page stays. A plugin's frame goes
 * nowhere (docs/design/plugins/runtime.md). */
function openOutside(request: WebResourceRequest): boolean {
  const url = request.getRequestUrl();
  if (url.startsWith(`${ORIGIN}/`) || url.startsWith('about:')) {
    return false;
  }
  if (request.isMainFrame()) {
    const want: Want = { action: 'ohos.want.action.viewData', entities: ['entity.system.browsable'], uri: url };
    Shell.context.startAbility(want);
  }
  return true;
}

/** The bridge for the app's own pages alone, not a plugin's frame (docs/design/plugins/runtime.md). */
const SCHEME_HOST = ORIGIN.split('://');
const BRIDGE_FOR = `{"javascriptProxyPermission":{"urlPermissionList":[{"scheme":"${SCHEME_HOST[0]}","host":"${SCHEME_HOST[1]}","port":"","path":""}]}}`;

/** The launch window's icon as the system draws it, at its pixels (apps/web/scripts/icons.js). */
const START_ICON = '420px';

/** The web app, as on Android and iOS (docs/harmonyos.md#和网页端的桥). */
@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private bridge: Bridge = new Bridge();
  /** The launch window as the system draws it, over the page until the page has drawn its own, which goes on from
   * it (docs/ui.md#启动画面): the system takes its own away as the app first draws, before the page has. */
  @State covered: boolean = true;

  aboutToAppear(): void {
    // Chrome's DevTools reach debug builds' pages (docs/harmonyos.md#测试).
    webview.WebviewController.setWebDebuggingAccess(Shell.context.applicationInfo.debug);
  }

  build() {
    Stack() {
      Web({ src: `${ORIGIN}/`, controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .databaseAccess(true)
        .fileAccess(false)
        // Sounds before the page is touched, as the other apps let it.
        .mediaPlayGestureAccess(false)
        // Local mode's server is at http://127.0.0.1.
        .mixedMode(MixedMode.All)
        .keyboardAvoidMode(WebKeyboardAvoidMode.RESIZE_CONTENT)
        .zoomAccess(false)
        // The page's `prefers-color-scheme` as the system is: light always unless set.
        .darkMode(WebDarkMode.Auto)
        .javaScriptProxy({
          object: this.bridge,
          name: 'NextTodoHarmony',
          methodList: ['addsCards'],
          asyncMethodList: ['call'],
          controller: this.controller,
          permission: BRIDGE_FOR,
        })
        // Before the page at `src` loads.
        .onControllerAttached(() => {
          Shell.attach(this.controller);
          servePages(this.controller);
        })
        .onPageBegin(() => Shell.loading())
        .onPageEnd(() => Shell.writeInsets())
        .onFirstContentfulPaint(() => this.getUIContext().animateTo({ duration: 150 }, () => {
          this.covered = false;
        }))
        .onLoadIntercept((event) => openOutside(event.data))
        .onRenderExited(() => rendererGone())
        .onTouch((event) => Shell.touched(event))
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
        .width('100%')
        .height('100%')
      if (this.covered) {
        Column() {
          Image($r('app.media.startIcon')).width(START_ICON).height(START_ICON)
        }
        .justifyContent(FlexAlign.Center)
        .backgroundColor($r('app.color.start_window_background'))
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
        .width('100%')
        .height('100%')
        .transition(TransitionEffect.OPACITY)
      }
    }
  }

  /** The page goes back itself, or leaves the app (`App.minimizeApp`). */
  onBackPress(): boolean {
    Shell.emit('backButton');
    return true;
  }
}
