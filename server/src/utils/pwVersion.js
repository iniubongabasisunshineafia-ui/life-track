const crypto = require('crypto');

// A short fingerprint of the stored password hash. It goes inside the login token, so when the
// password changes every older token stops matching and those sessions are logged out.
module.exports = (passwordHash) => crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 12);
