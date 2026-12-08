import { Router } from 'express';
import { renderPdf } from '../services/pdfRender.js';
import { AppError } from '../utils/errors.js';
import rateLimit from 'express-rate-limit';

export function createPdfRouter() {
  const router = Router();
  const limiter = rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'PDF_RATE_LIMIT', 'Too many PDF requests. Try again shortly.')) });
  router.post('/render', limiter, async (req, res, next) => {
    try {
      const pdf = await renderPdf(req.body?.html, req.body?.format);
      res.set('Cache-Control', 'no-store, private');
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', 'attachment; filename="document.pdf"');
      return res.send(pdf);
    } catch (err) { return next(err); }
  });
  return router;
}
