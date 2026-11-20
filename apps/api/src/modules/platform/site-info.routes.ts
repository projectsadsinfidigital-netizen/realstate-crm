/** Public business details for the website's Contact, Terms and Privacy pages (no login). */
import { Router, type Request, type Response } from 'express';
import type { PublicSiteInfo } from '@rems/shared-types';
import { getSettings } from '../../shared/platform-settings.js';

export const publicSiteInfoRouter = Router();

publicSiteInfoRouter.get('/', async (_req: Request, res: Response) => {
  const s = await getSettings();
  const body: PublicSiteInfo = {
    businessName: s.sellerName,
    address: s.sellerAddress,
    gstin: s.sellerGstin,
    email: s.supportEmail,
    phone: s.supportPhone,
    whatsapp: s.supportWhatsapp,
    trialDays: s.trialDays,
    graceDays: s.graceDays,
  };
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json(body);
});