'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { hashPassword, checkPassword, signToken, requireAuth } = require('../auth');
const { validateRegister, validateLogin } = require('../validation');
const { wrap, toUser } = require('./helpers');

// Empreinte bcrypt factice (valeur aléatoire) : la vérification prend le même temps
// que l'e-mail existe ou non, ce qui empêche de deviner quels comptes existent.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);

function authRouter({ pool, config }) {
  const router = express.Router();
  const tokenOptions = { secret: config.jwtSecret, expiresIn: config.jwtExpiresIn };

  // Protection contre les attaques par force brute sur la connexion
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.loginRateLimit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { errors: ['Trop de tentatives, réessayez plus tard'] },
  });

  router.post(
    '/register',
    wrap(async (req, res) => {
      const errors = validateRegister(req.body);
      if (errors.length) return res.status(400).json({ errors });
      const email = req.body.email.trim().toLowerCase();
      const existing = await pool.query('SELECT 1 FROM users WHERE email = $1', [email]);
      if (existing.rowCount) return res.status(409).json({ errors: ['Cette adresse e-mail est déjà utilisée'] });

      const hash = await hashPassword(req.body.password);
      const { rows } = await pool.query(
        'INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name, created_at',
        [email, req.body.name.trim(), hash],
      );
      const user = toUser(rows[0]);
      req.log.info({ userId: user.id }, 'compte créé');
      res.status(201).json({ token: signToken(user, tokenOptions), user });
    }),
  );

  router.post(
    '/login',
    loginLimiter,
    wrap(async (req, res) => {
      const errors = validateLogin(req.body);
      if (errors.length) return res.status(400).json({ errors });
      const { rows } = await pool.query('SELECT id, email, name, password_hash, created_at FROM users WHERE email = $1', [
        req.body.email.trim().toLowerCase(),
      ]);
      const row = rows[0];
      const ok = await checkPassword(req.body.password, row ? row.password_hash : DUMMY_HASH);
      if (!row || !ok) {
        req.log.warn('échec de connexion');
        return res.status(401).json({ errors: ['E-mail ou mot de passe incorrect'] });
      }
      const user = toUser(row);
      res.json({ token: signToken(user, tokenOptions), user });
    }),
  );

  router.get(
    '/me',
    requireAuth(config.jwtSecret),
    wrap(async (req, res) => {
      const { rows } = await pool.query('SELECT id, email, name, created_at FROM users WHERE id = $1', [req.userId]);
      if (!rows[0]) return res.status(401).json({ errors: ['Compte introuvable'] });
      res.json(toUser(rows[0]));
    }),
  );

  return router;
}

module.exports = { authRouter };
