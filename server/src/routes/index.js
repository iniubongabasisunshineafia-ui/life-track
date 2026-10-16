const router = require('express').Router();

router.get('/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));
router.use('/auth', require('./auth'));
router.use('/readings', require('./readings'));
router.use('/contacts', require('./contacts'));
router.use('/alerts', require('./alerts'));
router.use('/profile', require('./profile'));
router.use('/reports', require('./reports'));
router.use('/activity', require('./activity'));
router.use('/account', require('./account'));

module.exports = router;
