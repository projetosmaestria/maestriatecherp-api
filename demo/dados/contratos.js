// Vendas > Contratos (cad_orca TIPO 4): contratos fictícios para a tela de Contratos do SAX Web e os prints da wiki.
// Tudo pela API demo (gravação, aprovação, cancelamento, adendo, reajuste, renovação e assinatura), para o histórico
// ter alterações reais. A assinatura usa o simulador (demo/assinatura_simulado.js, porta 3096): nada sai da máquina.
// Contratos: vigente com títulos gerados (um pago) e assinado; vencendo em ~15 dias; vencido; cancelado com motivo e
// multa; adendo; reajustado; renovado (e a renovação); quinzenal com proporcional desligado; trimestral convertido em
// pedido; reprovado; em aberto aguardando assinatura; e um em aberto sem aprovar.
// Sozinho: node demo/dados/contratos.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA_ASSINATURA = process.env.PORTA_ASSINATURA || 3096;
const SIM = `http://127.0.0.1:${PORTA_ASSINATURA}`;
const MOTIVOS = ['Cliente encerrou as atividades', 'Troca de fornecedor', 'Inadimplência', 'Insatisfação com o atendimento'];
// PDF mínimo fictício (o PDF de verdade é gerado pelo front; aqui só para o simulador receber um arquivo)
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF').toString('base64');

async function limpar() {
  const T = u.T;
  const ids = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE TIPO = '4'`)).map((r) => r.CODIGO);
  if (!ids.length) return;
  await u.sql(`DELETE t FROM ${T('financeiro', 'ct_receb')} t JOIN ${T('principal', 'par_orca')} p ON p.CODIGO = t.PARCELA_ID WHERE p.ORCAMENTO IN (?)`, [ids]);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'C0%' AND HISTORICO LIKE 'Contrato..:%'`);
  for (const t of ['pro_orca', 'ser_orca', 'par_orca', 'obs_orc', 'vend_orca']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (?)`, [ids]);
  for (const t of ['contrato_reajuste', 'contrato_assinatura']) if (await u.existeTabela('principal', t)) await u.sql(`DELETE FROM ${T('principal', t)} WHERE CONTRATO_ID IN (?)`, [ids]);
  await u.sql(`DELETE FROM ${T('principal', 'motivo_can_contrato')} WHERE LIG_ID_CONTRATO IN (?)`, [ids]);
  await u.sql(`DELETE FROM ${T('principal', 'assinatura_eletronica')} WHERE CONTRATO_ID IN (?)`, [ids]);
  await u.sql(`DELETE FROM ${T('principal', 'arquivos_upload')} WHERE CONTRATO_ID IN (?)`, [ids]);
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET CODIGO_ORCAMENTO_PAI = NULL, ASSINATURA_ORIGEM_ID = NULL WHERE CODIGO IN (?)`, [ids]);
  await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?)`, [ids]);
}

/** Cria o contrato pela API (sem parcelas), gera as parcelas pela vigência com o total gravado e regrava. */
async function criarContrato(c) {
  const corpo = {
    tipo: 4, filial_id: 1, cliente_id: c.cliente, vendedor_id: c.vendedor, setor_id: c.setor, status: c.status || 0,
    inicio_vigencia: u.dia(c.inicio), fim_vigencia: u.dia(c.fim), periodicidade: c.periodicidade || 'M', dia_vencimento: c.dia || 10,
    dia_limite: c.diaLimite || 0, desconto_vencimento: c.desconto || 0, cliente_financeiro_id: c.financeiro || 0, responsavel_financeiro_id: c.responsavel || 0,
    represent_legal: c.representante || '', cpf_repres: c.representante ? '123.456.789-09' : '', testemunha_1: 'Marina Duarte Lopes', cpf_test_1: '987.654.321-00',
    testemunha_2: 'Rogério Antunes Pires', cpf_test_2: '111.444.777-35', observacoes: c.obs || '',
    servicos: c.servicos.map(([servico, quantidade, unitario], i) => ({ sequencia: i + 1, servico, quantidade, unitario, desconto: 0 })),
    parcelas: [],
  };
  const r = await u.api('POST', '/pedidos_venda', corpo);
  const codigo = r.codigo;
  const p = await u.api('POST', '/pedidos_venda/contratos/parcelas', {
    inicio: corpo.inicio_vigencia, fim: corpo.fim_vigencia, periodicidade: corpo.periodicidade, dia: corpo.dia_vencimento, dia2: c.dia2,
    dia_limite: corpo.dia_limite, valor: r.total_geral, tipo_receb: c.tipo || 2, filial: 1,
  });
  await u.api('PUT', `/pedidos_venda/${codigo}`, { parcelas: p.parcelas });
  return codigo;
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'contrato_assinatura'))) {
    const aviso = 'Contratos: rode antes o scripts_banco/script_contratos.sql no demo (e na engepad, que o demo copia)';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  // Parâmetros: aviso de vencimento em 30 dias, sem parcela proporcional, títulos ao aprovar na empresa 1
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET PRAZO_AVISO_VENCIMENTO_CONTRATO = 30, PARCELA_PROPORCIONAL_CONTRATO = 'N'`);
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET CRIAR_PARCELA_APROVAR_CONTRATO = 'S' WHERE FILIAL = 1`);
  const [m] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'motivo_cancelamento_contrato')}`);
  if (!m.qtd) await u.inserir('principal', 'motivo_cancelamento_contrato', MOTIVOS.map((MOTIVO) => ({ MOTIVO })));
  const [motivo] = await u.sql(`SELECT ID_MOTIVO_CANCELAMENTO_CONTRATO id FROM ${T('principal', 'motivo_cancelamento_contrato')} WHERE MOTIVO = ?`, ['Troca de fornecedor']);
  // XKEY Assinatura da empresa 1 ligada ao simulador (token fictício)
  await u.sql(`DELETE FROM ${T('principal', 'integracao_assinaturaeletronica')} WHERE EMPRESA_ID = 1`);
  await u.inserir('principal', 'integracao_assinaturaeletronica', [{ EMPRESA_ID: 1, ATIVO: 'S', URL: `${SIM}/xkey`, IDENTIFICADOR: 'demo', TOKEN: 'token-ficticio-assinatura', SALVA_CONTRATO: 'N' }]);
  // D4Sign da empresa 1 ligada ao mesmo simulador (Integrações > D4Sign; cofre e pasta fictícios). Com as duas ligadas,
  // a XKEY Assinatura é a usada no envio: para os prints da D4Sign, desligue a XKEY na tabela acima
  await u.sql(`DELETE FROM ${T('principal', 'integracao_assinaturaeletronicad4sign')} WHERE EMPRESA_ID = 1`);
  const colD4 = new Set((await u.sql(`SHOW COLUMNS FROM ${T('principal', 'integracao_assinaturaeletronicad4sign')}`)).map((c) => c.Field));
  await u.inserir('principal', 'integracao_assinaturaeletronicad4sign', [{
    EMPRESA_ID: 1, ATIVO: 'S', URL: `${SIM}/d4sign`, TOKEN: 'token-ficticio-d4sign', CHAVE: 'chave-ficticia-d4sign', SALVA_CONTRATO: 'N',
    ALTERA_STATUS: 'S', STATUS_SOLICITACAO_ASSINATURA: 2,
    ...(colD4.has('COFRE_PADRAO') ? { COFRE_PADRAO: 'cofre-ficticio-0002', PASTA_PADRAO: 'pasta-ficticia-0003' } : {}),
  }]);
  const [setor] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'setores')} ORDER BY CODIGO LIMIT 1`);
  const [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE RECEITA_DESPESA = 'R' ORDER BY CODIGO DESC LIMIT 1`);
  const base = { setor: setor.CODIGO, vendedor: 2 };
  const ids = {};

  // 1. Vigente, aprovado (títulos), primeiro título pago e assinado pelo simulador
  ids.vigente = await criarContrato({ ...base, cliente: 39, inicio: -60, fim: 300, dia: 10, servicos: [[9, 1, 890]], representante: 'Helena Prado Siqueira', responsavel: 31, obs: 'Manutenção preventiva mensal das bombas (contrato fictício).' });
  await u.api('POST', `/pedidos_venda/${ids.vigente}/contrato/aprovar`, { plano: plano.CODIGO });
  const [primeiro] = await u.sql(`SELECT t.CODIGO, t.VALOR FROM ${T('financeiro', 'ct_receb')} t JOIN ${T('principal', 'par_orca')} p ON p.CODIGO = t.PARCELA_ID WHERE p.ORCAMENTO = ? ORDER BY t.VENCIMENTO LIMIT 1`, [ids.vigente]);
  // Pagamento simulado direto no banco (só para mostrar título pago na prévia e o bloqueio da exclusão)
  if (primeiro) await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET VALOR_PAGO = VALOR, DATA_PGTO = ? WHERE CODIGO = ?`, [u.dia(-48), primeiro.CODIGO]);
  // 2. Vencendo em ~15 dias (aprovado)
  ids.vencendo = await criarContrato({ ...base, vendedor: 4, cliente: 14, inicio: -350, fim: 15, dia: 5, servicos: [[2, 1, 450]] });
  await u.api('POST', `/pedidos_venda/${ids.vencendo}/contrato/aprovar`, {});
  // 3. Vencido há 10 dias, depois renovado com reajuste de 5%
  ids.vencido = await criarContrato({ ...base, cliente: 4, inicio: -375, fim: -10, dia: 15, servicos: [[1, 1, 320]] });
  const renov = await u.api('POST', `/pedidos_venda/${ids.vencido}/contrato/renovar`, { percentual: 5, indice: 'IPCA (fictício)' });
  ids.renovacao = renov.codigo;
  // 4. Vencido há 20 dias e não renovado (aparece em "Vencidos")
  ids.vencido2 = await criarContrato({ ...base, vendedor: 5, cliente: 6, inicio: -385, fim: -20, dia: 20, servicos: [[4, 1, 210]] });
  // 5. Cancelado com motivo e multa
  ids.cancelado = await criarContrato({ ...base, cliente: 16, inicio: -90, fim: 270, dia: 10, servicos: [[9, 1, 640]] });
  await u.api('POST', `/pedidos_venda/${ids.cancelado}/contrato/aprovar`, { plano: plano.CODIGO });
  await u.api('POST', `/pedidos_venda/${ids.cancelado}/contrato/cancelar`, {
    motivo_id: motivo.id, motivo: 'Cliente passou a usar equipe própria (fictício).', plano: plano.CODIGO,
    multa: { valor: 1280, vencimento: u.dia(20), tipo_receb: 2, parcelas: 2 },
  });
  // 6. Adendo do contrato vigente
  const ad = await u.api('POST', `/pedidos_venda/${ids.vigente}/contrato/adendo`, { itens: true, parcelas: false, partes: true });
  ids.adendo = ad.codigo;
  // 7. Reajustado (aprovado, depois 4,62% a partir de hoje)
  ids.reajustado = await criarContrato({ ...base, vendedor: 4, cliente: 5, inicio: -200, fim: 165, dia: 25, servicos: [[2, 2, 380]] });
  await u.api('POST', `/pedidos_venda/${ids.reajustado}/contrato/aprovar`, { plano: plano.CODIGO });
  await u.api('POST', '/pedidos_venda/contratos/reajuste', { ids: [ids.reajustado], percentual: 4.62, indice: 'IGP-M 12 meses (fictício)' });
  // 8. Quinzenal, em aberto
  ids.quinzenal = await criarContrato({ ...base, cliente: 18, inicio: 5, fim: 95, periodicidade: 'Q', dia: 5, dia2: 20, servicos: [[11, 1, 180]] });
  // 9. Trimestral convertido em pedido (Finalizar)
  ids.trimestral = await criarContrato({ ...base, vendedor: 5, cliente: 28, inicio: -30, fim: 335, periodicidade: 'T', dia: 1, servicos: [[10, 1, 1500]] });
  await u.api('POST', `/pedidos_venda/${ids.trimestral}/aprovar`, {});
  // 10. Reprovado
  ids.reprovado = await criarContrato({ ...base, cliente: 22, inicio: 10, fim: 375, dia: 10, servicos: [[1, 1, 260]] });
  await u.api('POST', `/pedidos_venda/${ids.reprovado}/reprovar`, { motivo: 'Cliente achou o valor acima do orçamento previsto.' });
  // 11. Enviado para assinatura (aguardando) e o vigente assinado pelo simulador
  const estado = await fetch(`${SIM}/_simulador/estado`).then((r) => r.json()).catch(() => null);
  if (estado) {
    ids.assinatura = await criarContrato({ ...base, cliente: 24, inicio: 1, fim: 366, dia: 10, servicos: [[9, 1, 720]] });
    await u.api('POST', `/pedidos_venda/${ids.assinatura}/contrato/assinatura`, { pdf: PDF, signatarios: [{ nome: 'Lívia Moraes Teixeira', email: 'livia.moraes@exemplo.com.br' }] });
    await u.api('POST', `/pedidos_venda/${ids.vigente}/contrato/assinatura`, { pdf: PDF, signatarios: [{ nome: 'Helena Prado Siqueira', email: 'helena.siqueira@exemplo.com.br' }] });
    const [a] = await u.sql(`SELECT DOCUMENTO_ID d FROM ${T('principal', 'contrato_assinatura')} WHERE CONTRATO_ID = ? ORDER BY ID DESC LIMIT 1`, [ids.vigente]);
    await fetch(`${SIM}/_simulador/assinar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ documento: a.d, situacao: 'assinado' }) });
  } else if (ctx && ctx.avisos) ctx.avisos.push(`Contratos: simulador de assinatura fora do ar em ${SIM} (rode demo/subir.sh)`);
  // 12. Em aberto sem aprovar (pode ser excluído)
  ids.aberto = await criarContrato({ ...base, cliente: 21, inicio: 15, fim: 380, dia: 10, servicos: [[2, 1, 300]] });

  const qtd = Object.keys(ids).length;
  if (ctx && ctx.contagem) ctx.contagem.contratos = qtd;
  return qtd;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    await u.prepararApi();
    if (process.argv.includes('--limpar')) await limpar();
    const qtd = await gerar();
    console.log(`contratos: ${qtd} registros gerados`);
    if (u.falhas.length) u.falhas.forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
