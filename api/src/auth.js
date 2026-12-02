'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const BCRYPT_ROUNDS = 10;

function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

function checkPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

function signToken(user, { secret, expiresIn }) {
  return jwt.sign({ sub: String(user.id), name: user.name }, secret, { expiresIn, algorithm: 'HS256' });
}

// Middleware : exige un en-tête "Authorization: Bearer <jeton>" valide.
function requireAuth(secret) {
  return (req, res, next) => {
    const header = req.get('authorization') || '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({ errors: ['Authentification requise'] });
    }
    try {
      const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
      req.userId = Number(payload.sub);
      return next();
    } catch {
      return res.status(401).json({ errors: ['Jeton invalide ou expiré'] });
    }
  };
}

module.exports = { hashPassword, checkPassword, signToken, requireAuth };
