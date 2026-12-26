import { Want } from '@kit.AbilityKit';
import { display } from '@kit.ArkUI';
import { formBindingData, FormExtensionAbility, formInfo } from '@kit.FormKit';
import { draw, shown, tell } from './Draw';
import { fetchLists, forUser, HttpError } from './Fetch';
import { Files, remove, write } from './Files';
import { app, Card, card, Ended, forgetList } from './Kept';
import { speaking } from './Say';
import { failed, log } from './RunLog';

/** What a card's `message` says. */
interface Message {
  params: MessageParams;
}

interface MessageParams {
  turn?: string;
}

/** Of a card's rectangle, in vp. */
interface Size {
  width: number;
  height: number;
}

/** Where a card is, a `formInfo.FormLocation`, as HarmonyOS 6 (API 20) and later say: `FormParam.FORM_LOCATION_KEY`, which is
 * missing as the app runs. */
const LOCATION = 'ohos.extra.param.key.form_location';

/** Whether `location` is a page to add cards from, `FORM_CENTER` or `FORM_MANAGER`. */
const offers = (location: number | undefined): boolean => location === 1 || location === 2;

/** The cards' extension, in a process of its own (docs/harmonyos.md#实现): it keeps which cards are on the
 * home screen, and fetches their lists itself as the system wakes it, the app's process not running. */
export default class Widgets extends FormExtensionAbility {
  /** Set up for this process, before anything else: the extension has no `onCreate`. */
  private here(): void {
    Files.use(this.context, 'card');
  }

  onAddForm(want: Want): formBindingData.FormBindingData {
    this.here();
    const params = want.parameters!;
    const id = params[formInfo.FormParam.IDENTITY_KEY] as string;
    const density = display.getDefaultDisplaySync().densityPixels;
    const c: Card = {
      kind: params[formInfo.FormParam.NAME_KEY] as string,
      dimension: params[formInfo.FormParam.DIMENSION_KEY] as number,
      // Added again by the system, at times, as the app is installed anew (measured): first placed then.
      placed: card(id)?.placed ?? Date.now(),
      // In px, as measured.
      width: (params[formInfo.FormParam.WIDTH_KEY] as number) / density,
      height: (params[formInfo.FormParam.HEIGHT_KEY] as number) / density,
      turned: card(id)?.turned,
      offered: offers(params[LOCATION] as number | undefined),
    };
    write(`card-${id}`, c);
    this.refresh([id], false);
    return shown(id, c);
  }

  /** Picked from the page it was offered in, it is put up. */
  onFormLocationChanged(id: string, location: formInfo.FormLocation): void {
    this.here();
    const c = card(id);
    if (c !== undefined) {
      c.offered = offers(location);
      write(`card-${id}`, c);
    }
  }

  /** As the system has it: every half hour, and at the time `draw` set. */
  onUpdateForm(id: string): void {
    this.here();
    this.refresh([id], false);
  }

  /** The refresh button; or a folder picked at the title, `turn` its ID, or empty for all the card lists. */
  onFormEvent(id: string, message: string): void {
    this.here();
    const to = (JSON.parse(message) as Message).params.turn;
    const c = card(id);
    if (to === undefined || c === undefined) {
      this.refresh(undefined, true);
      return;
    }
    c.turned = { to: to === '' ? undefined : to, at: Date.now() };
    write(`card-${id}`, c);
    this.drawn(draw([id]));
    if (c.kind === 'next' && to !== '') {
      // Only the first were fetched, of any folder: the rest of this one's.
      this.refresh([id], false);
    }
  }

  onSizeChanged(id: string, dimension: formInfo.FormDimension, rect: Size): void {
    this.here();
    const c = card(id);
    if (c !== undefined) {
      c.dimension = dimension;
      c.width = rect.width;
      c.height = rect.height;
      write(`card-${id}`, c);
      this.drawn(draw([id]));
    }
  }

  onRemoveForm(id: string): void {
    this.here();
    remove(`card-${id}`);
    forgetList(id);
  }

  /** Fetches the lists of the cards `ids`, all by default, and draws them; a refresh `asked` for that fails
   * says so on the cards. A session the server says has ended shows as signed out, till the app signs in
   * again. */
  private refresh(ids: string[] | undefined, asked: boolean): void {
    // The session asked in: should the app sign in again meanwhile, the new one has not ended.
    const token = app().session?.token;
    log(asked ? 'cards refreshed by a tap' : 'cards refreshed');
    this.drawn(fetchLists(ids).catch((e: Error) => {
      const kept = app();
      if (e instanceof HttpError && e.status === 401 && token !== undefined) {
        const gone: Ended = { token: token };
        write('ended', gone);
      } else if (asked) {
        const say = speaking(Files.context.resourceManager, kept.language);
        tell(forUser(say, say.getStringSync($r('app.string.refreshing').id), e));
      } else {
        failed('cards not refreshed', e);
      }
    }).then(() => draw(ids)));
  }

  private drawn(drawing: Promise<void>): void {
    drawing.catch((e: Error) => failed('cards not drawn', e));
  }
}
