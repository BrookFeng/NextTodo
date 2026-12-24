import { BusinessError } from '@kit.BasicServicesKit';
import { Said } from './Server';
import { words } from './Words';
import { failed } from '../widgets/RunLog';

/** What a call from the page comes with: its one object, from JSON. */
export type Args = Record<string, Object>;

/** A plugin's method, as the page calls it through Capacitor's names (docs/harmonyos.md#和网页端的桥). */
export type Method = (args: Args) => Promise<Object | undefined>;

export type Plugin = Record<string, Method>;

/** `method`, its failure told as the other apps tell it: as the server's code words it, or else `what`
 * failed, try again later, the cause going to the log. */
export function work(what: Resource, method: Method): Method {
  return async (args: Args) => {
    try {
      return await method(args);
    } catch (e) {
      if (e instanceof Said) {
        throw e;
      }
      failed('told the page of a failure', e as Error);
      const say = words();
      throw new Error(say.getStringSync($r('app.string.failed_retry').id, say.getStringSync(what.id)));
    }
  };
}
