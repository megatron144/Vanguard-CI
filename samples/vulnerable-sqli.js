const express = require('express');
const router = express.Router();

router.get('/users', async (req, res) => {
  const email = req.query.email;
  const rows = await db.query(`SELECT id, name FROM users WHERE email = '${email}'`);
  res.json(rows);
});

router.post('/search', async (req, res) => {
  const docs = await Users.find(req.body);
  res.json(docs);
});

module.exports = router;
