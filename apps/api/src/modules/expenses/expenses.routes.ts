import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { MAX_UPLOAD_BYTES, expenseListQuerySchema, expenseSchema, updateExpenseSchema, uuidParamSchema, voidExpenseSchema } from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { actorOf, companyOf } from '../../shared/context.js';
import { AppError, badRequest } from '../../shared/errors.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import * as service from './expenses.service.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 } });
const single = (field: string) => (req: Request, res: Response, next: NextFunction) =>
  upload.single(field)(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      next(err.code === 'LIMIT_FILE_SIZE' ? new AppError(413, 'FILE_TOO_LARGE', 'Files can be at most 10 MB.') : badRequest(err.message));
    } else next(err);
  });

export const expensesRouter = Router();
expensesRouter.use(requireModule('expenses'));

/** ?format=csv exports all matching expenses for Excel. */
expensesRouter.get('/', requirePermission('expenses:read'), async (req: Request, res: Response) => {
  const q = parse(expenseListQuerySchema, req.query);
  const companyId = companyOf(req).id;
  if (q.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="expenses-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`${String.fromCharCode(0xfeff)}${await service.expensesCsv(companyId, q)}`);
    return;
  }
  res.json(await service.listExpenses(companyId, q));
});

expensesRouter.post('/', requirePermission('expenses:manage'), async (req: Request, res: Response) => {
  res.status(201).json(await service.createExpense(req, companyOf(req).id, actorOf(req), parse(expenseSchema, req.body)));
});

expensesRouter.get('/:id', requirePermission('expenses:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.getExpense(companyOf(req).id, id));
});

expensesRouter.patch('/:id', requirePermission('expenses:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.updateExpense(req, companyOf(req).id, id, parse(updateExpenseSchema, req.body)));
});

/** "Delete" = void with a reason. The entry stays in the books, excluded from totals. */
expensesRouter.post('/:id/void', requirePermission('expenses:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { reason } = parse(voidExpenseSchema, req.body);
  res.json(await service.voidExpense(req, companyOf(req).id, actorOf(req), id, reason));
});

/** multipart/form-data with a "file" field. */
expensesRouter.post('/:id/receipt', requirePermission('expenses:manage'), single('file'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  if (!req.file) throw badRequest('Attach a file in the "file" field.');
  res.json(await service.attachReceipt(req, companyOf(req).id, actorOf(req), id, req.file));
});

expensesRouter.get('/:id/receipt', requirePermission('expenses:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.receiptLink(req, companyOf(req).id, id));
});
