'use strict';

const isTest = process.env.NODE_ENV === 'test';

const config = {
  port: Number(process.env.PORT) || 3000,
  // Adresse de la base fournie par l'environnement (jamais écrite dans le code)
  databaseUrl: process.env.DATABASE_URL || '',
  jwtSecret: process.env.JWT_SECRET || '',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  logLevel: process.env.LOG_LEVEL || (isTest ? 'silent' : 'info'),
  appEnv: process.env.APP_ENV || 'local',
  loginRateLimit: Number(process.env.LOGIN_RATE_LIMIT) || 20,
};

function assertConfig() {
  if (!config.databaseUrl) throw new Error('DATABASE_URL manquant');
  if (!config.jwtSecret || config.jwtSecret.length < 16) {
    throw new Error('JWT_SECRET manquant ou trop court (16 caractères minimum)');
  }
}

module.exports = { config, assertConfig };
