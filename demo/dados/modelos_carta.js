// Modelos de carta de cobrança (Financeiro > Modelos de carta de cobrança) e a cotação de compra enviada pelo XKEYchat.
// Roda depois de demo/dados/xkeychat.js (integração da empresa 1 ligada ao simulador e os dois modelos "Demo XKEYchat",
// que ficam em uso: regra de cobrança automática e cartas enviadas — os casos de bloqueio da exclusão). Aqui, pela API
// (para o histórico ter inclusões e alterações reais):
//   - e-mail HTML com a repetição dos títulos vencidos e a vencer (empresa 1), alterado depois;
//   - WhatsApp texto sem uso (pode ser excluído);
//   - modelo de mensagem do XKEYchat (canal não oficial do simulador) com as variáveis preenchidas;
//   - e-mail da empresa 2 (aparece só para quem tem a empresa 2 liberada);
//   - WhatsApp texto inativo (filtro "Inativos" e selo na grid; some da escolha nas regras e no envio);
//   - o link da cotação aberta da empresa 1 enviado ao fornecedor pelo XKEYchat (a cotação da empresa 3 segue pelo
//     WhatsApp Web, sem XKEYchat).
// Sozinho: node demo/dados/modelos_carta.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const crypto = require('crypto');
const u = require('./util');

const PREFIXO = 'Exemplo -';
const EMAIL = `<p>»E6[000], »X2[000]</p>
<p>Prezado(a) <b>»C1[000]</b>,</p>
<p>Não identificamos o pagamento do título abaixo:</p>
<p>»N0[000] · »G1[000] · »G2[000] · »G3[000]</p>
<p>Títulos vencidos em seu nome:</p>
»»[LOOPVENCIDAS]
<p>- »N1[000] · »G4[000] · »G5[000] · »G6[000]</p>
<p>Se já pagou, desconsidere este aviso. Pague pelo Pix copia e cola: »G4[000]</p>
<p>Atenciosamente,<br>»E1[000]<br>CNPJ »E2[000]</p>`;

async function limpar() {
  await u.sql(`DELETE FROM ${u.T('principal', 'configuracao_carta_cobranca')} WHERE DESCRICAO LIKE ?`, [`${PREFIXO}%`]);
}

async function gerar(ctx) {
  if (!ctx || !ctx.avisos) await u.prepararApi();
  await limpar();
  const criar = (corpo) => u.api('POST', '/modelo_carta/', corpo, { tolerar: true });

  const email = await criar({ descricao: `${PREFIXO} carta por e-mail (5 dias)`, filial: 1, formato: 'EMAIL_HTML', texto: EMAIL });
  await criar({
    descricao: `${PREFIXO} lembrete antes do vencimento`, filial: 1, formato: 'WHATSAPP_TEXT',
    texto: 'Olá, »C1[000]!\nLembrete: o documento »N0[000] (»G2[000]) vence em »G3[000].\nPix copia e cola: »G4[000]\n»E1[000]',
  });
  await criar({
    descricao: `${PREFIXO} lembrete (modelo de mensagem)`, filial: 1, formato: 'WHATSAPP_MODELO_MENSAGEM',
    template_id: 'a1000000-0000-4000-8000-000000000004', template_nome: 'lembrete_pagamento', canal_id: 'c0a8b1e2-0000-4000-8000-000000000003', anexo: 'SEM_ANEXO',
    variaveis: [{ id: 'nome', valor: '»C1[000]' }, { id: 'documento', valor: '»N0[000]' }, { id: 'vencimento', valor: '»G3[000]' }, { id: 'pix', valor: '»G4[000]' }],
  });
  const [e2] = await u.sql(`SELECT FILIAL FROM ${u.T('principal', 'empresas')} WHERE FILIAL = 2`);
  if (e2) await criar({ descricao: `${PREFIXO} carta por e-mail`, filial: 2, formato: 'EMAIL_HTML', texto: '<p>Prezado(a) »C1[000],</p><p>O título »N0[000] venceu em »G3[000].</p><p>»E1[000]</p>' });
  await criar({
    descricao: `${PREFIXO} cobrança antiga (inativa)`, filial: 1, formato: 'WHATSAPP_TEXT', ativo: 'N',
    texto: 'Olá, »C1[000]. O documento »N0[000] venceu em »G3[000]. Entre em contato com o financeiro.\n»E1[000]',
  });
  // Alteração (histórico)
  if (email && email.id) {
    await u.api('PUT', `/modelo_carta/${email.id}`, { descricao: `${PREFIXO} carta por e-mail (5 dias após o vencimento)`, filial: 1, formato: 'EMAIL_HTML', texto: EMAIL.replace('Prezado(a)', 'Olá,') }, { tolerar: true });
  }

  // Cotação aberta da empresa 1: link do fornecedor 6 enviado pelo XKEYchat (o simulador recebe; o link é fictício)
  let cotacao = 0;
  const [k] = await u.sql(`SELECT c.CODIGO codigo FROM ${u.T('principal', 'cad_cota')} c JOIN ${u.T('principal', 'cotacao_fornecedor_resposta')} r ON r.COTACAO = c.CODIGO AND r.FORNECEDOR = 6
    WHERE c.SITUACAO = 'EA' AND c.FILIAL = 1 ORDER BY c.CODIGO LIMIT 1`);
  if (k) {
    // Demo gerado há dias: o prazo para resposta já passou e o link não seria gerado
    await u.sql(`UPDATE ${u.T('principal', 'cotacao_complemento')} SET PRAZO_RESPOSTA = NOW() + INTERVAL 7 DAY WHERE COTACAO = ? AND PRAZO_RESPOSTA < NOW()`, [k.codigo]);
    const g = await u.api('POST', `/cotacoes_compra/${k.codigo}/link/6`, {}, { tolerar: true });
    if (g) {
      const link = `http://localhost:8095/cotacao/demo${crypto.randomBytes(57).toString('base64url')}`;
      const r = await u.api('POST', `/cotacoes_compra/${k.codigo}/link/6/whatsapp`, { link }, { tolerar: true });
      if (r) cotacao = k.codigo;
    }
  }

  const [r] = await u.sql(`SELECT COUNT(*) total FROM ${u.T('principal', 'configuracao_carta_cobranca')}`);
  const resumo = `${r.total} modelos${cotacao ? `; cotação ${cotacao} enviada pelo XKEYchat` : ''}`;
  if (ctx && ctx.contagem) ctx.contagem['Modelos de carta'] = resumo; else console.log('Modelos de carta:', resumo);
  return Number(r.total) || 0;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Modelos de carta: dados do demo apagados'); }
      await gerar(null);
      if (u.falhas.length) console.log('Avisos:\n  ' + u.falhas.join('\n  '));
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
