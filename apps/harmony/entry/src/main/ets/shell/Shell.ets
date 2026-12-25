import { common, ConfigurationConstant } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { display, window } from '@kit.ArkUI';
import { deviceInfo } from '@kit.BasicServicesKit';

/** On a computer the app is in a window of its own among others (docs/harmonyos.md#电脑). */
export const onComputer: boolean = deviceInfo.deviceType === '2in1';

/** Its window's title bar is the page's to draw: from API 14 on, before which the system moves no window without its own. */
export const drawsTitleBar: boolean = onComputer && deviceInfo.sdkApiVersion >= 14;

/** How far down a computer's window's buttons reach, in vp. */
const BUTTONS = 40;

/** An event for the page, named as Capacitor's App plugin names it. */
interface Event {
  name: string;
  data: Object;
}

/** What the app's parts share: the page's WebView, the window and the ability's context
 * (docs/harmonyos.md#和网页端的桥). */
export class Shell {
  static context: common.UIAbilityContext;
  static window: window.Window;
  /** In the foreground. */
  static active: boolean = false;
  /** The page loaded now, counted from the first. */
  static page: number = 0;
  /** Where the pointer was pressed, until it is let go. */
  private static pressed: TouchObject | undefined;
  /** It was where the page has it move the window: as the pointer goes on, the window goes along. */
  private static moving: boolean = false;
  private static controller: webview.WebviewController | undefined;
  private static listening: Set<string> = new Set();
  private static waiting: Event[] = [];

  static attach(controller: webview.WebviewController): void {
    Shell.controller = controller;
    Shell.window.on('avoidAreaChange', () => Shell.writeInsets());
  }

  /** Takes the title bar off a computer's window, all but its three buttons, which stay over the page: it keeps clear of
   * them by what `writeInsets` gives it. */
  static drawToTop(): void {
    Shell.window.setWindowDecorVisible(false);
    Shell.window.setWindowDecorHeight(BUTTONS);
    // Else a double click there is the system's too, besides `zoom`.
    Shell.window.setWindowTitleMoveEnabled(false);
    Shell.window.on('windowTitleButtonRectChange', () => Shell.writeInsets());
  }

  /** The pointer pressed now moves the window, unless it was let go before the page could say so. */
  static move(): void {
    Shell.moving = drawsTitleBar && Shell.pressed !== undefined;
  }

  /** The pointer on the page, which hears it too and says by `move` where it was pressed: the system moves a window only from
   * in here. */
  static touched(event: TouchEvent): void {
    const at = event.touches[0];
    if (event.type === TouchType.Down) {
      Shell.moving = false;
      Shell.pressed = at;
    } else if (event.type === TouchType.Move && Shell.moving && Shell.pressed &&
      Math.hypot(at.windowX - Shell.pressed.windowX, at.windowY - Shell.pressed.windowY) > 4) {
      Shell.moving = false;
      Shell.window.startMoving();
    } else if (event.type === TouchType.Up || event.type === TouchType.Cancel) {
      Shell.moving = false;
      Shell.pressed = undefined;
    }
  }

  /** Makes a computer's window as large as the screen, or as it was again. */
  static async zoom(): Promise<void> {
    if (Shell.window.getWindowStatus() === window.WindowStatusType.FLOATING) {
      await Shell.window.maximize(window.MaximizePresentation.EXIT_IMMERSIVE);
    } else {
      await Shell.window.recover();
    }
  }

  /** Shows the system's bars, and a computer's window's buttons, as over a page of `color`, `dark` or light. */
  static async colorBars(color: string, dark: boolean): Promise<void> {
    const icons = dark ? '#FFFFFF' : '#000000';
    await Shell.window.setWindowSystemBarProperties({ statusBarContentColor: icons, navigationBarContentColor: icons });
    Shell.window.setWindowBackgroundColor(color);
    if (drawsTitleBar) {
      Shell.window.setDecorButtonStyle({
        colorMode: dark ? ConfigurationConstant.ColorMode.COLOR_MODE_DARK : ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT,
      });
    }
  }

  /** Runs `script` in the page: done when the page has run it. */
  static run(script: string): Promise<string> | undefined {
    return Shell.controller?.runJavaScript(script);
  }

  /** Tells the page of `name`, if it listens. */
  static emit(name: string, data: Object = new Object()): void {
    if (Shell.listening.has(name)) {
      Shell.run(`window.nextTodoHarmony.emit(${JSON.stringify(name)}, ${JSON.stringify(data)})`);
    }
  }

  /** Tells the page of `name`, or keeps it until the page listens: for what comes before the page has
   * started, as the link a reminder opened the app with. */
  static keep(name: string, data: Object): void {
    if (Shell.listening.has(name)) {
      Shell.emit(name, data);
    } else {
      Shell.waiting.push({ name, data });
    }
  }

  /** The page listens for `name`: what was kept for it goes to it now. */
  static listen(name: string): void {
    Shell.listening.add(name);
    const kept = Shell.waiting.filter((e) => e.name === name);
    Shell.waiting = Shell.waiting.filter((e) => e.name !== name);
    kept.forEach((e) => Shell.emit(e.name, e.data));
  }

  /** A page starts loading: it listens anew. */
  static loading(): void {
    Shell.page++;
    Shell.listening.clear();
  }

  /** Writes how far the system's bars reach into the page, a computer's window's buttons too, as the variables the page
   * keeps clear of them by (`--safe-area-inset-*`), as Capacitor's SystemBars does on Android. */
  static writeInsets(): void {
    const density = display.getDefaultDisplaySync().densityPixels;
    const bars = Shell.window.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
    const indicator = Shell.window.getWindowAvoidArea(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR);
    // In full screen the window has no buttons.
    const buttons = drawsTitleBar && Shell.window.getTitleButtonRect().height > 0 ? BUTTONS : 0;
    const top = Math.max(bars.topRect.height / density, buttons);
    const bottom = Math.max(bars.bottomRect.height, indicator.bottomRect.height) / density;
    Shell.run(`document.documentElement.style.setProperty('--safe-area-inset-top', '${top}px');` +
      `document.documentElement.style.setProperty('--safe-area-inset-bottom', '${bottom}px')`);
  }
}
