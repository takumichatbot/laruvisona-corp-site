/* HP の画面の記述：機能ごとの部品を束ねる */
import { createRegistry } from '../registry';
import { abtestModule } from './abtest';
import { affiliateModule } from './affiliate';
import { agencyModule } from './agency';
import { analyticsModule } from './analytics';
import { blogModule } from './blog';
import { bookingModule } from './booking';
import { contactsModule } from './contacts';
import { customersModule } from './customers';
import { domainModule } from './domain';
import { editorModule } from './editor';
import { fillModule } from './fill';
import { growthModule } from './growth';
import { gscModule } from './gsc';
import { importModule } from './import';
import { laruModule } from './laru';
import { partnerModule } from './partner';
import { quickBarModule } from './quick-bar';
import { seoModule } from './seo';
import { settingsModule } from './settings';
import { shopModule } from './shop';
import { siteModule } from './site';
import { siteMoreModule } from './site-more';
import { supportModule } from './support';

export const hpModules = [siteModule, siteMoreModule, editorModule, quickBarModule, fillModule, importModule, contactsModule, analyticsModule, domainModule, blogModule, affiliateModule, partnerModule, seoModule, bookingModule, shopModule, customersModule, growthModule, settingsModule, gscModule, abtestModule, agencyModule, supportModule, laruModule];
export const hpRegistry = createRegistry(hpModules);
