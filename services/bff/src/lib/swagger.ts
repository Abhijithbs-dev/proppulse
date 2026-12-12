export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'PropPulse BFF API',
    version: '1.0.0',
    description:
      'Dedicated Backend-for-Frontend (BFF) for PropPulse MFEs (@proppulse/mfe-maintenance, @proppulse/mfe-gatepass, @proppulse/mfe-rent).',
  },
  servers: [{ url: 'http://localhost:4000', description: 'Local BFF' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/bff/auth/demo-switch': {
      post: { summary: 'Switch active demo role (dev/demo env-gated)', responses: { '200': { description: 'JWT issued' } } },
    },
    '/bff/copilot/query': {
      post: { summary: 'JWT-scoped Resident AI Copilot (@google/genai function calling + mock fallback)', responses: { '200': { description: 'Copilot response' } } },
    },
    '/bff/availability/slots': {
      get: { summary: 'Get technician/resident availability slots (Redis cached)', responses: { '200': { description: 'Slots list with X-Cache header' } } },
    },
    '/bff/availability/recommendations': {
      get: { summary: 'Get work-life pattern slot recommendations', responses: { '200': { description: 'Ranked slots' } } },
    },
    '/bff/profile/work-life': {
      put: { summary: 'Update household work-life profile', responses: { '200': { description: 'Updated profile & recommendations' } } },
    },
    '/bff/availability/my-slots': {
      put: { summary: 'Update caller availability slots & trigger auto-match', responses: { '200': { description: 'Slots updated' } } },
    },
    '/bff/tickets': {
      get: { summary: 'List work orders', responses: { '200': { description: 'Tickets list' } } },
      post: { summary: 'Create repair ticket with AI Photo Triage & auto-match', responses: { '201': { description: 'Ticket created' } } },
    },
    '/bff/tickets/{id}/status': {
      patch: { summary: 'Update ticket status (auto-assigns next OPEN ticket on COMPLETED)', responses: { '200': { description: 'Status updated' } } },
    },
    '/bff/tickets/{id}/feedback': {
      post: { summary: 'Submit 1-5 star rating & community feedback', responses: { '201': { description: 'Feedback saved' } } },
    },
    '/bff/technicians/community-ratings': {
      get: { summary: 'Community technician ratings & reviews (Redis cached)', responses: { '200': { description: 'Ratings & reviews' } } },
    },
    '/bff/gate-passes': {
      post: { summary: 'Create HMAC-SHA256 + jti single-use QR pass', responses: { '201': { description: 'Signed QR token' } } },
    },
    '/bff/gate-passes/verify': {
      post: { summary: 'Guard verifies & atomically consumes single-use QR pass', responses: { '200': { description: 'Verified' }, '410': { description: 'Already used or expired' } } },
    },
    '/bff/packages/intake': {
      post: { summary: 'Guard logs incoming parcel (auto-grouped by unit bin_code)', responses: { '201': { description: 'Grouped parcel' } } },
    },
    '/bff/packages/my-group': {
      get: { summary: 'Get active grouped parcels & consolidated Pickup QR', responses: { '200': { description: 'Active package group' } } },
    },
    '/bff/packages/collect': {
      post: { summary: 'Guard scans consolidated Pickup QR to mark batch COLLECTED', responses: { '200': { description: 'Batch collected' } } },
    },
    '/bff/invoices': {
      get: { summary: 'List itemized monthly rent & maintenance invoices', responses: { '200': { description: 'Invoices' } } },
    },
    '/bff/invoices/{id}/pay': {
      post: { summary: 'Pay invoice with mandatory Idempotency-Key', responses: { '201': { description: 'Payment recorded' } } },
    },
    '/bff/invoices/{id}/receipt.pdf': {
      get: { summary: 'Download itemized PDF tax receipt', responses: { '200': { description: 'PDF stream' } } },
    },
    '/bff/expenses/summary': {
      get: { summary: 'Monthly & yearly intake/outake expense summary (Redis cached)', responses: { '200': { description: 'Expense summary' } } },
    },
    '/bff/expenses/ai-analysis': {
      get: { summary: 'AI Monthly Intake/Outake & Unnecessary Payment Analyzer', responses: { '200': { description: 'AI financial analysis' } } },
    },
  },
};
