require('dotenv').config({ quiet: true });

const config = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 3000,
  jwtSecret: process.env.JWT_SECRET,
  cookieName: 'lt_token',
  cookieMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
};

if (!config.jwtSecret) {
  throw new Error('JWT_SECRET is missing. Copy .env.example to .env and set it.');
}

// A guessable signing secret lets anyone forge a login cookie, so production refuses weak ones.
const WEAK = ['replace-with-a-long-random-string', 'changeme', 'secret', 'test-secret'];
if (config.env === 'production' && (config.jwtSecret.length < 32 || WEAK.includes(config.jwtSecret))) {
  throw new Error('JWT_SECRET is too weak for production. Use 32+ random characters (node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))").');
}

module.exports = config;
