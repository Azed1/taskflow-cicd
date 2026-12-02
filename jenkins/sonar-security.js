'use strict';

// Après l'analyse SonarQube : récupère les problèmes de sécurité de gravité haute.
// Fonctionne avec SonarQube (serveur) et SonarQube Cloud.
//
// Variables : SONAR_HOST_URL, SONAR_TOKEN, SONAR_PROJECT_KEY, SONAR_ORGANIZATION (Cloud uniquement)
// Écrit reports/sonar-security.txt et sort avec le code :
//   0 = aucun risque élevé, 3 = au moins un risque élevé, 1 = erreur d'accès à SonarQube

const fs = require('fs');

const host = (process.env.SONAR_HOST_URL || '').replace(/\/$/, '');
const token = process.env.SONAR_TOKEN || '';
const projectKey = process.env.SONAR_PROJECT_KEY || 'taskflow';
const organization = process.env.SONAR_ORGANIZATION || '';

const HIGH_SEVERITIES = ['BLOCKER', 'CRITICAL'];
const HIGH_IMPACTS = ['HIGH', 'BLOCKER'];

async function get(path, params) {
  const query = new URLSearchParams(params);
  if (organization) query.set('organization', organization);
  const res = await fetch(`${host}${path}?${query}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`${path} : HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

// Vulnérabilité "haute" : gravité classique BLOCKER/CRITICAL, ou impact Sécurité HIGH/BLOCKER (SonarQube 10+)
function isHigh(issue) {
  if (HIGH_SEVERITIES.includes(issue.severity)) return true;
  return (issue.impacts || []).some((i) => i.softwareQuality === 'SECURITY' && HIGH_IMPACTS.includes(i.severity));
}

const where = (x) => `${(x.component || '').split(':').pop()}:${x.line || '?'}`;

async function main() {
  if (!host || !token) throw new Error('SONAR_HOST_URL et SONAR_TOKEN sont obligatoires');

  const issues = await get('/api/issues/search', {
    componentKeys: projectKey,
    types: 'VULNERABILITY',
    resolved: 'false',
    ps: '100',
  });
  const hotspots = await get('/api/hotspots/search', { projectKey, status: 'TO_REVIEW', ps: '100' });

  const highIssues = issues.issues.filter(isHigh);
  const highHotspots = hotspots.hotspots.filter((h) => h.vulnerabilityProbability === 'HIGH');
  const dashboard = `${host}/dashboard?id=${encodeURIComponent(projectKey)}`;

  const lines = [
    `Projet SonarQube : ${projectKey}`,
    `Tableau de bord : ${dashboard}`,
    '',
    `Vulnérabilités ouvertes : ${issues.issues.length} (dont ${highIssues.length} de gravité haute)`,
    `Points sensibles à revoir : ${hotspots.hotspots.length} (dont ${highHotspots.length} à risque HIGH)`,
  ];
  if (highIssues.length) {
    lines.push('', 'Vulnérabilités de gravité haute :');
    for (const i of highIssues) lines.push(`  - [${i.rule}] ${where(i)} : ${i.message}`);
  }
  if (highHotspots.length) {
    lines.push('', 'Points sensibles à risque HIGH :');
    for (const h of highHotspots) lines.push(`  - [${h.securityCategory}] ${where(h)} : ${h.message}`);
  }

  const text = `${lines.join('\n')}\n`;
  fs.mkdirSync('reports', { recursive: true });
  fs.writeFileSync('reports/sonar-security.txt', text);
  process.stdout.write(text);
  process.exitCode = highIssues.length + highHotspots.length > 0 ? 3 : 0;
}

main().catch((err) => {
  console.error(`Contrôle de sécurité SonarQube impossible : ${err.message}`);
  process.exitCode = 1;
});
