/* HP の画面の記述：機能ごとの部品を束ねる */
import { createRegistry } from '../registry';
import { analyticsModule } from './analytics';
import { contactsModule } from './contacts';
import { siteModule } from './site';

export const hpModules = [siteModule, contactsModule, analyticsModule];
export const hpRegistry = createRegistry(hpModules);
