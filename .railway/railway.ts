import { defineRailway, project, service } from 'railway/iac';

export const partial = 'tallymatic';
export default defineRailway(() => {
  const api = service('tallymatic', {
    build: { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' },
    healthcheck: '/api/health',
    healthcheckTimeout: 180,
    deploy: { restartPolicyType: 'ON_FAILURE', restartPolicyMaxRetries: 5 },
  });

  return project('tallymatic', { variables: { managed: false }, resources: [api] });
});
