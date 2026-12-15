const crypto = require('node:crypto');
const http = require('node:http');

// Configuração — deve bater com o .env
const secret = 'whsec_meu_teste_local_123';
const customHeaderName = 'X-Waha-Secret';

// Payload de teste (simula um evento session.status do WAHA)
const payload = JSON.stringify({
  event: 'session.status',
  session: 'agroreal',
  timestamp: Math.floor(Date.now() / 1000),
  payload: {
    status: 'SCAN_QR_CODE'
  }
});

console.log('=== Teste de Webhook WAHA ===');
console.log('URL: http://localhost:3001/api/webhooks/whatsapp');
console.log('Secret configurado:', secret ? 'SIM' : 'NÃO');
console.log('Cabeçalho customizado:', customHeaderName);
console.log('');

async function enviar(headers) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port: 3001,
      path: '/api/webhooks/whatsapp',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...headers
      }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        resolve({ status: res.statusCode, body: data });
      });
    });

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function main() {
  // Teste 1: Sem cabeçalho de autenticação (deve retornar 401)
  console.log('Teste 1 — Sem autenticação (esperado 401):');
  try {
    const r1 = await enviar({});
    console.log('  Status:', r1.status);
    console.log('  Body:', r1.body);
  } catch (e) {
    console.log('  Erro de conexão:', e.message);
    console.log('  Verifique se o backend está rodando: npm run dev');
    return;
  }
  console.log('');

  // Teste 2: Cabeçalho customizado inválido (deve retornar 401)
  console.log('Teste 2 — Cabeçalho inválido (esperado 401):');
  try {
    const r2 = await enviar({ [customHeaderName]: 'senha_errada' });
    console.log('  Status:', r2.status);
    console.log('  Body:', r2.body);
  } catch (e) {
    console.log('  Erro:', e.message);
  }
  console.log('');

  // Teste 3: Cabeçalho customizado válido (deve retornar 200)
  console.log('Teste 3 — Cabeçalho válido (esperado 200):');
  try {
    const r3 = await enviar({ [customHeaderName]: secret });
    console.log('  Status:', r3.status);
    console.log('  Body:', r3.body);
  } catch (e) {
    console.log('  Erro:', e.message);
  }
  console.log('');

  // Teste 4: HMAC SHA-512 válido (deve retornar 200)
  console.log('Teste 4 — HMAC SHA-512 válido (esperado 200):');
  try {
    const hmac512 = crypto.createHmac('sha512', secret).update(payload).digest('hex');
    const r4 = await enviar({
      'x-webhook-hmac': 'sha512=' + hmac512,
      'x-webhook-hmac-algorithm': 'sha512'
    });
    console.log('  Status:', r4.status);
    console.log('  Body:', r4.body);
  } catch (e) {
    console.log('  Erro:', e.message);
  }
  console.log('');

  // Teste 5: HMAC SHA-256 válido (deve retornar 200)
  console.log('Teste 5 — HMAC SHA-256 válido (esperado 200):');
  try {
    const hmac256 = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    const r5 = await enviar({
      'x-webhook-hmac': 'sha256=' + hmac256,
      'x-webhook-hmac-algorithm': 'sha256'
    });
    console.log('  Status:', r5.status);
    console.log('  Body:', r5.body);
  } catch (e) {
    console.log('  Erro:', e.message);
  }

  console.log('');
  console.log('=== Fim dos testes ===');
}

main();
