const express = require('express');
const path = require('path');
const fs = require('fs');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');

// Load local .env file without overriding already-set process.env variables
try {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    lines.forEach(line => {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const [k, ...v] = trimmed.split('=');
        if (k && v.length > 0) {
          const key = k.trim();
          if (process.env[key] === undefined) {
            process.env[key] = v.join('=').trim();
          }
        }
      }
    });
  }
} catch (e) {
  console.warn('Could not read .env file directly:', e.message);
}

const db = require('./config/db');
const { auditMiddleware } = require('./middleware/auditLogger');
const { addClient } = require('./services/realtime');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'ua_2026_jwt_secret_key_elegance_confidence_excellence';

// Trust reverse proxy (needed behind Vercel / cloud load balancers for rate-limit & cookies)
app.set('trust proxy', 1);

// 1. Security Headers with Helmet
const useHttpsOnly = Boolean(process.env.VERCEL);
app.use(
  helmet({
    hsts: useHttpsOnly ? undefined : false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "blob:", "https:", "*"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: null
      }
    },
    crossOriginEmbedderPolicy: false
  })
);

// 2. CORS configuration
app.use(cors({
  origin: true,
  credentials: true
}));

// 3. Global Rate Limiter: generous limit for LAN/serverless traffic, skip local loopback
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10000,
  skip: (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests from this IP, please try again later.' }
});
app.use('/api', globalLimiter);

// 4. Body and Cookie Parsers
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// 5. Audit Logging Middleware
app.use(auditMiddleware);

// 5b. Health Check
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    mode: db.isPostgres ? 'postgres' : 'sqlite',
    dbConfigured: db.isConfigured !== false,
    vercel: Boolean(process.env.VERCEL),
    blobEnabled: Boolean(process.env.BLOB_READ_WRITE_TOKEN)
  });
});

// 5c. Ensure database schema/seed is initialized on serverless cold starts before API handlers run
app.use('/api', async (req, res, next) => {
  try {
    await db.ensureInitialized();
    next();
  } catch (err) {
    console.error('Database initialization error:', err);
    res.status(503).json({
      success: false,
      message: 'Database not ready: ' + (err.message || 'Check DATABASE_URL configuration.')
    });
  }
});

// 6. Real-Time SSE Stream Endpoint
app.get('/api/realtime/stream', async (req, res) => {
  let token = req.query.token || (req.cookies ? req.cookies.token : null);
  if (!token && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({ success: false, message: 'Authentication token required for real-time stream.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await db.get('SELECT id, username, full_name, role, is_active FROM users WHERE id = ?', decoded.id);

    if (!user || !user.is_active) {
      return res.status(403).json({ success: false, message: 'User inactive or invalid.' });
    }

    addClient(req, res, user);
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid token for real-time stream.' });
  }
});

// 7. API Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/contestants', require('./routes/contestants'));
app.use('/api/categories', require('./routes/categories'));
app.use('/api/segments', require('./routes/segments'));
app.use('/api/criteria', require('./routes/criteria'));
app.use('/api/scores', require('./routes/scores'));
app.use('/api/results', require('./routes/results'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/audit', require('./routes/audit'));
app.use('/api/system', require('./routes/system'));

// 8. Serve Static Assets and Uploads
const frontendPath = path.resolve(__dirname, '..', 'frontend');
const uploadsPath = path.resolve(__dirname, 'uploads');

app.use('/uploads', express.static(uploadsPath));
app.use('/assets', express.static(path.join(frontendPath, 'assets')));
app.use('/css', express.static(path.join(frontendPath, 'css')));
app.use('/js', express.static(path.join(frontendPath, 'js')));
app.use('/pages', express.static(path.join(frontendPath, 'pages')));
app.get('/manifest.json', (req, res) => {
  res.sendFile(path.join(frontendPath, 'manifest.json'));
});

app.get('/', (req, res) => {
  res.sendFile(path.join(frontendPath, 'pages', 'index.html'));
});

// 9. Global 404 Handler for API
app.all(/^\/api(\/.*)?$/, (req, res) => {
  res.status(404).json({ success: false, message: 'API route not found' });
});

// 10. Global Error Handler
app.use((err, req, res, next) => {
  console.error('Unhandled Server Error:', err);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'An internal server error occurred.'
  });
});

// Start Server locally (Vercel imports the Express `app` directly)
if (require.main === module) {
  db.ensureInitialized()
    .then(() => {
      app.listen(PORT, () => {
        console.log('================================================================');
        console.log(' UNIVERSITY OF THE ASSUMPTION');
        console.log(' MR. & MS. UA 2027 REAL-TIME SCORING AND TABULATION SYSTEM');
        console.log('================================================================');
        console.log(` Server running at: http://localhost:${PORT}`);
        console.log(` Public Home:       http://localhost:${PORT}/`);
        console.log(` Public Results:    http://localhost:${PORT}/pages/results.html`);
        console.log(` Role Login:        http://localhost:${PORT}/pages/login.html`);
        console.log('----------------------------------------------------------------');
        console.log(' Tabulation Stages:');
        console.log('   Preliminary (100%): Pre-Pageant (50%) + Coronation Night (50%)');
        console.log('   Final Four  (100%): Question & Answer Reset to 0 (Beauty 50% + Wit 50%)');
        console.log('================================================================');
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}

module.exports = app;
