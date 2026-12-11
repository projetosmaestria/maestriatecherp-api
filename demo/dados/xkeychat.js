// XKEYchat (WhatsApp oficial): integração da empresa 1 ligada ao simulador (demo/xkeychat_simulado.js, porta 3097 — não há
// conta de teste, nada sai da máquina), webhook com chave fixa (o simulador devolve a situação das mensagens), canal,
// atendente e carteira no vendedor 1, modelos de carta de WhatsApp (texto e modelo aprovado com variáveis e boleto),
// uma regra de cobrança automática com a cobrança ligada no SAX Web e envios de exemplo pela API:
//   - mensagem para seis clientes: dois com "Não receber mensagens por WhatsApp" (bloqueados), um com celular terminado
//     em 0000 (o simulador devolve FAILED pelo webhook) e os demais enviados/entregues;
//   - carta de cobrança por WhatsApp de dois títulos; um envio cancelado na fila; um com erro 500 aguardando repetição.
// Sozinho: node demo/dados/xkeychat.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');
const simulador = require('../xkeychat_simulado');

const PORTA = process.env.PORTA_XKEYCHAT || 3097;
const SIM = `http://127.0.0.1:${PORTA}`;
const CHAVE_WEBHOOK = 'demo0xkeychat0webhook0empresa01';
const sim = (rota, corpo) => fetch(SIM + rota, { method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
  .then((r) => r.json());
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function limpar() {
  const T = u.T;
  for (const t of ['xkeychat_envio_arquivo', 'xkeychat_envio', 'xkeychat_configuracao', 'xkeychat_trava']) if (await u.existeTabela('principal', t)) await u.sql(`DELETE FROM ${T('principal', t)}`);
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'XKEYCHAT'`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'parametros_cobranca_automatica')} WHERE CARTA_COBRANCA_ID IN (SELECT ID FROM (SELECT ID FROM ${T('principal', 'configuracao_carta_cobranca')} WHERE DESCRICAO LIKE 'Demo XKEYchat%') x)`);
  await u.sql(`DELETE FROM ${T('principal', 'configuracao_carta_cobranca')} WHERE DESCRICAO LIKE 'Demo XKEYchat%'`);
  await u.sql(`DELETE FROM ${T('principal', 'integracao_helena')} WHERE EMPRESA_ID = 1`);
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET HELENA_ID = NULL, NAO_RECEBER_WHATSAPP = 'N'`).catch(() => {});
  await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET HELENA_ID = NULL, CARTEIRA_HELENA_ID = NULL`);
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'xkeychat_envio'))) {
    const aviso = 'XKEYchat: rode antes o scripts_banco/script_xkeychat.sql no demo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const estado = await sim('/_simulador/estado').catch(() => null);
  if (!estado) {
    const aviso = `XKEYchat: simulador fora do ar em ${SIM} (rode demo/subir.sh)`;
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  await sim('/_simulador/reiniciar', {});

  // Webhook com chave fixa (subir.sh aponta o simulador para ela)
  const [param] = await u.sql(`SELECT empresa_id FROM ${T('principal', 'empresa_parametros')} WHERE empresa_id = 1`);
  if (param) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET whatsapp_webhook_chave = ? WHERE empresa_id = 1`, [CHAVE_WEBHOOK]);
  else await u.sql(`INSERT INTO ${T('principal', 'empresa_parametros')} (empresa_id, whatsapp_webhook_chave, data_cadastro, data_alteracao) VALUES (1, ?, NOW(), NOW())`, [CHAVE_WEBHOOK]);

  // Integração da empresa 1 (pela API, para o log de alterações)
  await u.api('PUT', '/xkeychat/empresa/1', { ativo: 'S', url: SIM, token: simulador.TOKEN, canal: '5543990000002', nome_contato: '»A2 (cód. »A1)' });

  // Atendente e carteira no vendedor 1; dois clientes que não aceitam WhatsApp; um celular sem WhatsApp (0000)
  const base = simulador.dadosIniciais();
  await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET HELENA_ID = ?, CARTEIRA_HELENA_ID = ? WHERE CODIGO = 1`, [base.atendentes[0].id, base.carteiras[0].id]);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE IFNULL(CELULAR, '') <> '' ORDER BY CODIGO LIMIT 6`)).map((x) => Number(x.c));
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET NAO_RECEBER_WHATSAPP = 'S' WHERE CODIGO IN (?)`, [clientes.slice(3, 5)]);
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET CELULAR = '(44) 99999-0000' WHERE CODIGO = ?`, [clientes[2]]);

  // Modelos de carta de WhatsApp (o desktop grava o texto em latin1, com ¤ no lugar das aspas)
  const texto = 'Olá, »C1!\r\nO título »N0 (»G2) venceu em »G3.\r\nPara pagar, use o Pix: »G4\r\n»E1';
  const cartaTexto = await u.inserir('principal', 'configuracao_carta_cobranca', [{ CONFIGURACAO: Buffer.from(texto, 'latin1'), FORMATO: 'WHATSAPP_TEXT', FILIAL: 1, DESCRICAO: 'Demo XKEYchat - cobrança (texto)' }]);
  const cartaModelo = await u.inserir('principal', 'configuracao_carta_cobranca', [{
    CONFIGURACAO: null, FORMATO: 'WHATSAPP_OFICIAL', FILIAL: 1, DESCRICAO: 'Demo XKEYchat - boleto (modelo aprovado)',
    WHATSAPP_OFICIAL_NOME: base.templates[1].name, WHATSAPP_OFICIAL_TEMPLATE_ID: base.templates[1].id, WHATSAPP_OFICIAL_ANEXO: 'DOCUMENTO_BOLETO',
    WHATSAPP_OFICIAL_VARIAVEIS: JSON.stringify([{ id: 'nome', value: '»C1' }, { id: 'documento', value: '»N0' }]), WHATSAPP_OFICIAL_CHANNEL_ID: base.canais[1].id,
  }]);

  // Regra de cobrança automática (no vencimento) e cobrança automática ligada no SAX Web
  await u.api('POST', '/xkeychat/cobranca_automatica/1/regras', { carta: cartaModelo, condicao: 'DEPOIS', dias: 3, parametro: 'VENCIMENTO', ativo: 'S', anexar_boleto: 'S', todos_tipos: 'S', agrupa: 'N', dias_uteis: 'N', retroativo: 'N', equipe: base.equipes[0].id, equipe_nome: base.equipes[0].name, finalizar_atendimento: 'S' });
  await u.api('POST', '/xkeychat/cobranca_automatica/1/regras', { carta: cartaTexto, condicao: 'ANTES', dias: 2, parametro: 'VENCIMENTO', ativo: 'N', anexar_boleto: 'N', todos_tipos: 'S', agrupa: 'S', dias_uteis: 'S', retroativo: 'S' });
  await u.api('PUT', '/xkeychat/cobranca_automatica/1', { ligada: 'S', hora_inicio: '08:00', hora_fim: '18:00' });

  // Mensagem para seis clientes
  await u.api('POST', '/xkeychat/mensagem', { empresa: 1, clientes, texto: 'Olá, {primeiro_nome}! Nossa loja estará fechada no feriado. Obrigado pela preferência.' }, { tolerar: true });
  // Carta de cobrança por WhatsApp de dois títulos em aberto da empresa 1 (clientes que aceitam WhatsApp)
  const titulos = await u.sql(`SELECT r.CODIGO c FROM ${T('financeiro', 'ct_receb')} r JOIN ${T('publico', 'cad_clie')} cl ON cl.CODIGO = r.CLIENTE
    WHERE r.FILIAL = 1 AND IFNULL(r.VALOR_PAGO, 0) = 0 AND IFNULL(cl.CELULAR, '') <> '' AND cl.NAO_RECEBER_WHATSAPP = 'N' AND cl.CELULAR NOT LIKE '%0000' ORDER BY r.VENCIMENTO LIMIT 2`);
  if (titulos.length) await u.api('POST', '/cobranca/carta/enviar', { codigos: titulos.map((x) => Number(x.c)), carta: cartaTexto, canal: 'whatsapp' }, { tolerar: true });
  await esperar(2500);

  // Um envio que fica na fila com erro 500 (repetição em 10 min) e um cancelado
  await sim('/_simulador/config', { falhar500: 6 });
  await u.api('POST', '/xkeychat/mensagem', { empresa: 1, clientes: [clientes[0]], texto: 'Seu pedido foi separado e sai para entrega amanhã.' }, { tolerar: true });
  await esperar(1500);
  await sim('/_simulador/config', { falhar500: 0 });
  const [naFila] = await u.sql(`SELECT ID id FROM ${T('principal', 'xkeychat_envio')} WHERE SITUACAO = 'PENDENTE' ORDER BY ID DESC LIMIT 1`);
  await u.sql(`INSERT INTO ${T('principal', 'xkeychat_envio')} (EMPRESA_ID, ORIGEM, REGISTRO_TABELA, REGISTRO_ID, CLIENTE_ID, DESTINATARIO, TELEFONE, TIPO, TEXTO, SITUACAO, TENTATIVAS, DATA_CADASTRO, DATA_SITUACAO, USUARIO_ID)
    SELECT 1, 'mensagem', 'cad_clie', CODIGO, CODIGO, NOME, '5544999990001', 'TEXTO', 'Lembrete: sua visita técnica está marcada para amanhã às 9h.', 'CANCELADO', 0, NOW() - INTERVAL 1 DAY, NOW() - INTERVAL 1 DAY, 1
    FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [clientes[1]]);

  await finalizacoes();

  const [r] = await u.sql(`SELECT COUNT(*) total, SUM(SITUACAO IN ('ENVIADO','ENTREGUE','LIDO')) enviados, SUM(SITUACAO = 'FALHA') falhas, SUM(SITUACAO = 'BLOQUEADO') bloqueados,
    SUM(SITUACAO = 'PENDENTE') fila FROM ${T('principal', 'xkeychat_envio')}`);
  const resumo = `${r.total} envios (${r.enviados || 0} enviados, ${r.falhas || 0} falhas, ${r.bloqueados || 0} bloqueados, ${r.fila || 0} na fila${naFila ? '' : ' — nenhum ficou na fila'})`;
  if (ctx && ctx.contagem) ctx.contagem['XKEYchat (envios)'] = resumo; else console.log('XKEYchat:', resumo);
  return Number(r.total) || 0;
}

// Cobrança automática com "Finalizar o atendimento" (chamado 52430): três envios da regra com o resultado na coluna
// Atendimento — dois concluídos e um mantido aberto porque o cliente respondeu. Só com a coluna FINALIZACAO
// (script_xkeychat_finalizar_atendimento.sql); o simulador conclui de verdade só nos envios feitos com a API no ar.
async function finalizacoes() {
  const T = u.T;
  const [col] = await u.sql(`SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${T('principal', 'xkeychat_envio').split('.')[0].replace(/`/g, '')}'
    AND TABLE_NAME = 'xkeychat_envio' AND COLUMN_NAME = 'FINALIZACAO'`);
  if (!Number(col.n)) return 0;
  const titulos = await u.sql(`SELECT r.CODIGO c, cl.CODIGO cli, cl.NOME nome FROM ${T('financeiro', 'ct_receb')} r JOIN ${T('publico', 'cad_clie')} cl ON cl.CODIGO = r.CLIENTE
    WHERE r.FILIAL = 1 AND IFNULL(r.VALOR_PAGO, 0) = 0 AND cl.NAO_RECEBER_WHATSAPP = 'N'
      AND r.CODIGO = (SELECT MAX(r2.CODIGO) FROM ${T('financeiro', 'ct_receb')} r2 WHERE r2.CLIENTE = r.CLIENTE AND r2.FILIAL = 1 AND IFNULL(r2.VALOR_PAGO, 0) = 0)
    ORDER BY r.VENCIMENTO DESC LIMIT 3`);
  const resultados = ['Finalizado', 'Finalizado', 'Não finalizado: o cliente já escreveu no atendimento.'];
  let i = 0;
  for (const t of titulos) {
    await u.sql(`INSERT INTO ${T('principal', 'xkeychat_envio')} (EMPRESA_ID, ORIGEM, REGISTRO_TABELA, REGISTRO_ID, CLIENTE_ID, DESTINATARIO, TELEFONE, TIPO, TEXTO,
        SITUACAO, TENTATIVAS, DATA_CADASTRO, DATA_SITUACAO, USUARIO_ID, FINALIZACAO)
      VALUES (1, 'cobranca_automatica', 'ct_receb', ?, ?, ?, ?, 'TEXTO', ?, 'ENTREGUE', 1, NOW() - INTERVAL 2 HOUR, NOW() - INTERVAL 2 HOUR, 1, ?)`,
    [t.c, t.cli, t.nome, `55449998800${i + 1}`, `Olá! O título ${t.c} venceu há 3 dias. Segue o boleto para pagamento.`, resultados[i]]);
    i += 1;
  }
  return i;
}

module.exports = { gerar, limpar, finalizacoes };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('XKEYchat: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
