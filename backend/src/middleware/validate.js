import { ValidationError } from '../utils/errors.js';

export function validateBody(schema) {
    return (req, _res, next) => {
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
            const fieldErrors = {};
            for (const issue of parsed.error.issues) {
                const key = issue.path.join('.') || '_root';
                fieldErrors[key] = issue.message;
            }
            return next(new ValidationError('Invalid request payload', fieldErrors));
        }
        req.validatedBody = parsed.data;
        return next();
    };
}
