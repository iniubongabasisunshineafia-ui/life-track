const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const config = require('./config');
const routes = require('./routes');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { sameOrigin, noStore } = require('./middleware/security');
const { apiLimiter } = require('./middleware/rateLimit');

const app = express();

app.set('trust proxy', 1); // needed behind Render/Railway so secure cookies and rate limits work

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
      },
    },
  })
);
app.use(cors({ origin: false })); // same-origin only; frontend is served by this app
app.use('/api', noStore, apiLimiter, sameOrigin);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

app.use('/api/v1', routes);
app.use('/api', notFound); // unknown API routes return JSON 404, not the HTML page

// Frontend (built in Sprint 2)
app.use(express.static(path.join(__dirname, '../../client')));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
