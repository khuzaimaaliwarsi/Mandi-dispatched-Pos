import { Router } from 'express';
import { readDashboard, readBalanceSheet, readOperatingPL, readDailyRegister, readStockReport, readTripReport, readRefunds } from '../services/readModels.js';
import { pool } from '../db/pool.js';
import { getDashboardSummary, getGeneralLedgerReport } from '../services/reportService.js';
import { withTransaction } from '../db/transaction.js';
import { readPartyGeneralLedger } from '../services/partyGeneralLedger.js';
import { range } from '../services/readModels.js';
import { ValidationError } from '../utils/errors.js';
import { getTrialBalance } from '../services/financeService.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseOptionalDate(val, fallback) {
    if (val === undefined || val === null || val === '') return fallback;
    if (typeof val !== 'string' || !ISO_DATE_RE.test(val)) return null;
    return val;
}

export function createReportRouter({ dbPool = pool } = {}) {
    const router = Router();

    router.get('/dashboard', async (req, res, next) => {
        try {
            const asOfDate = parseOptionalDate(req.query.asOfDate, '9999-12-31');
            if (!asOfDate) {
                return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid asOfDate; expected YYYY-MM-DD' } });
            }
            return res.json(await getDashboardSummary(dbPool, { asOfDate }));
        } catch (err) {
            return next(err);
        }
    });

    router.get('/general-ledger', async (req, res, next) => {
        try {
            const from = parseOptionalDate(req.query.from, '1900-01-01');
            const to = parseOptionalDate(req.query.to, '9999-12-31');
            if (!from || !to) {
                return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid date range; expected YYYY-MM-DD' } });
            }
            return res.json(await getGeneralLedgerReport(dbPool, { from, to }));
        } catch (err) {
            return next(err);
        }
    });

    router.get('/party-general-ledger', async (req,res,next) => {
        try {
            const [,to]=range(req.query);
            const {role='',balanceType='',search=''}=req.query;
            if (![role,balanceType,search].every(v=>typeof v==='string') || !['','r','p','z'].includes(balanceType)) throw new ValidationError('Invalid party ledger filters');
            const result=await withTransaction(client=>readPartyGeneralLedger(client,{from:req.query.from||'',to,role,balanceType,search}),{dbPool,isolationLevel:'REPEATABLE READ'});
            return res.json(result);
        } catch(err) { return next(err); }
    });

    router.get('/trial-balance', async (req, res, next) => {
        try {
            const asOfDate = parseOptionalDate(req.query.asOfDate, '9999-12-31');
            if (!asOfDate) {
                return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid asOfDate; expected YYYY-MM-DD' } });
            }
            return res.json(await getTrialBalance(dbPool, { asOfDate }));
        } catch (err) {
            return next(err);
        }
    });

    const report = (fn) => async (req,res,next) => {
        try { return res.json(await fn(dbPool,req.query)); } catch (err) { return next(err); }
    };
    router.get('/dashboard-metrics', report(readDashboard));
    router.get('/balance-sheet', report(readBalanceSheet));
    router.get('/income-expense', report((db,q) => readDailyRegister(db,q,'combined')));
    router.get('/detailed-income', report((db,q) => readDailyRegister(db,q,'income')));
    router.get('/detailed-expenses', report((db,q) => readDailyRegister(db,q,'expense')));
    router.get('/operating-pl', report(readOperatingPL));
    router.get('/bardana-stock', report(readStockReport));
    router.get('/trips', report(readTripReport));
    router.get('/refunds', report(readRefunds));
    return router;
}
