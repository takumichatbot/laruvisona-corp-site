/* HP の画面の記述：機能ごとの部品を束ねる */
import { createRegistry } from '../registry';
import { analyticsModule } from './analytics';
import { blogModule } from './blog';
import { contactsModule } from './contacts';
import { domainModule } from './domain';
import { seoModule } from './seo';
import { siteModule } from './site';

export const hpModules = [siteModule, contactsModule, analyticsModule, domainModule, blogModule, seoModule];
export const hpRegistry = createRegistry(hpModules);
