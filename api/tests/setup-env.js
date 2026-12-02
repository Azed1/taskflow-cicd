'use strict';

// Variables d'environnement des tests. Base PostgreSQL de test :
//  - sur le poste : `npm run db:test` (conteneur sur le port 5434)
//  - dans Jenkins : DATABASE_URL est fourni par jenkins/test-with-db.sh
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://postgres:test@localhost:5434/postgres';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secret-utilise-uniquement-par-les-tests';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
process.env.LOGIN_RATE_LIMIT = process.env.LOGIN_RATE_LIMIT || '5';
