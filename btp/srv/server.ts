import cds from '@sap/cds';
import {
    cacheControlMiddleware,
    corsMiddleware,
    headerMiddleware,
    notFoundMiddleware
} from './lib/middleware';
import { getReleaseStateCount, loadReleaseState } from './features/releaseState-feature';

const LOG = cds.log('Init');
const IS_PROD = process.env.NODE_ENV === 'production';

cds.on('bootstrap', async (app) => {
    LOG.debug('Start custom Bootstrap');

    // Fix OVP SmartFilterBar generating invalid OData: when no filter values are selected,
    // SmartFilterBar emits "filter()" (empty) in $apply, which CAP's OData parser rejects with 400.
    //
    // Strategy: emit-override — intercept req.emit('data'/'end') to modify the body before
    // body-parser sees it. Content-length is deleted (so raw-body skips size validation) and
    // transfer-encoding: chunked is set (so typeis.hasBody() still returns true, preventing
    // body-parser from skipping the request entirely).
    app.use('/odata/v4/analytics', (req: any, _res: any, next: any): void => {
        if (req.method !== 'POST') return next();
        // Only intercept $batch requests; skip other POST requests (actions, creates, etc.)
        const ct = (req.headers['content-type'] as string | undefined) ?? '';
        if (!ct.includes('multipart/mixed')) return next();

        const chunks: Buffer[] = [];
        const originalEmit = req.emit.bind(req);

        // Remove content-length so raw-body skips size validation after we shorten the body.
        // Add transfer-encoding: chunked so typeis.hasBody() still returns true — without it
        // body-parser silently skips reading the body and passes undefined to multipartToJson.
        delete req.headers['content-length'];
        req.headers['transfer-encoding'] = 'chunked';

        req.emit = function (event: string, ...args: any[]): boolean {
            if (event === 'data') {
                const chunk = args[0];
                chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
                return true;
            }
            if (event === 'end') {
                req.emit = originalEmit;
                const fixed = Buffer.concat(chunks).toString('utf8')
                    .replace(/\b\w+(?:\s+|%20)in(?:\s+|%20)\(\s*\)/g, '(1 eq 1)')
                    .replace(/filter\(\)\//g, '');
                originalEmit('data', Buffer.from(fixed, 'utf8'));
                originalEmit('end');
                return true;
            }
            return originalEmit(event, ...args);
        };

        next();
    });

    app.use(cacheControlMiddleware);
    app.use(headerMiddleware);
    app.use(corsMiddleware);

    // Disable the default CAP pages, like index.html, favicon and serving the /app directory staticly
    app.use('/favicon.ico', notFoundMiddleware);
    if (IS_PROD) {
        app.get('/', notFoundMiddleware);
    }
    LOG.debug('Bootstrap finished');
});

cds.on('served', async () => {
    if( !IS_PROD ) {
       // Check if Ratings are loaded
     const count = await getReleaseStateCount();
     if (count === 0) {
         await loadReleaseState();
       }
    }
});

export default cds.server;