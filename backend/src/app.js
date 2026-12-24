import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { requestIdMiddleware } from './middleware/requestId.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { createCsrfMiddleware } from './middleware/csrf.js';
import { createAuthenticateMiddleware } from './middleware/auth.js';
import { createHealthRouter } from './routes/healthRoutes.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createSettingsRouter } from './routes/settingsRoutes.js';
import { createFinanceRouter } from './routes/financeRoutes.js';
import { createPartyRouter } from './routes/partyRoutes.js';
import { createTripRouter } from './routes/tripRoutes.js';
import { createSettlementRouter } from './routes/settlementRoutes.js';
import { createInventoryRouter } from './routes/inventoryRoutes.js';
import { createExpenseRouter } from './routes/expenseRoutes.js';
import { createAttachmentRouter } from './routes/attachmentRoutes.js';
import { createReportRouter } from './routes/reportRoutes.js';
import { createStoreRouter } from './routes/storeRoutes.js';
import { createPdfRouter } from './routes/pdfRoutes.js';
import { readBusinessDocument } from './services/businessDocumentRead.js';
import { readInvoice } from './services/readModels.js';
import { errorHandler, notFoundHandler } from './utils/errors.js';
import { pool } from './db/pool.js';

export function createApp({ env, dbPool = pool } = {}) {
    const app = express();

    if (env.TRUST_PROXY) {
        app.set('trust proxy', 1);
    }

    app.use(helmet());
    app.use(
        cors({
            origin: (origin, callback) => {
                if (!origin || env.CORS_ORIGINS.includes(origin)) {
                    return callback(null, true);
                }
                return callback(new Error('Not allowed by CORS'));
            },
            credentials: true
        })
    );
    app.use(cookieParser());
    app.use((req, res, next) => express.json({ limit: req.method === 'POST' && /^\/api\/v1\/attachments(?:\/trip\/[0-9a-f-]+)?\/?$/i.test(req.path) ? '1500kb' : '1mb' })(req, res, next));
    app.use(requestIdMiddleware);
    app.use('/api/v1', apiLimiter);
    app.use('/api/v1', createCsrfMiddleware(env.CORS_ORIGINS));

    const authenticate = createAuthenticateMiddleware(dbPool);

    app.use('/api/v1', createHealthRouter(dbPool));
    app.use('/api/v1/auth', createAuthRouter({ env, authenticate, dbPool }));
    app.use('/api/v1/settings', authenticate, createSettingsRouter({ dbPool }));
    app.use('/api/v1/finance', authenticate, createFinanceRouter({ dbPool }));
    app.use('/api/v1/parties', authenticate, createPartyRouter({ dbPool }));
    app.use('/api/v1/trips', authenticate, createTripRouter({ dbPool }));
    app.use('/api/v1/stores', authenticate, createStoreRouter({ dbPool }));
    app.use('/api/v1/settlements', authenticate, createSettlementRouter({ dbPool }));
    app.use('/api/v1/inventory', authenticate, createInventoryRouter({ dbPool }));
    app.use('/api/v1/expenses', authenticate, createExpenseRouter({ dbPool }));
    app.use('/api/v1/attachments', authenticate, createAttachmentRouter({ dbPool }));
    app.get('/api/v1/documents/:ref', authenticate, async (req, res, next) => {
        try {
            res.set('Cache-Control', 'no-store');
            return res.json({ document: await readBusinessDocument(dbPool, req.params.ref, { readInvoice }) });
        } catch (err) { return next(err); }
    });
    app.use('/api/v1/pdf', authenticate, createPdfRouter());
    app.use('/api/v1/reports', authenticate, createReportRouter({ dbPool }));

    app.use(notFoundHandler);
    app.use(errorHandler);

    return app;
}
