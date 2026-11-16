/** PDF helpers loaded on demand – jsPDF is large and only needed when a document is downloaded. */
import type * as Pdf from './pdf';

const load = () => import('./pdf');

export const downloadReceipt = async (...a: Parameters<typeof Pdf.downloadReceipt>) => (await load()).downloadReceipt(...a);
export const downloadAllotmentLetter = async (...a: Parameters<typeof Pdf.downloadAllotmentLetter>) => (await load()).downloadAllotmentLetter(...a);
export const downloadCommissionStatement = async (...a: Parameters<typeof Pdf.downloadCommissionStatement>) => (await load()).downloadCommissionStatement(...a);
export const downloadCustomerStatement = async (...a: Parameters<typeof Pdf.downloadCustomerStatement>) => (await load()).downloadCustomerStatement(...a);
