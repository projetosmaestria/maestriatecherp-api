// Demander (simulador): integração da empresa 1 ligada ao simulador (demo/demander_simulado.js, porta 3083 — nada sai da
// máquina), gravada pela API em duas vezes (o histórico mostra uma alteração), com o token cifrado, tipos de pedido ×
// status e pedidos fictícios importados pela API em duas leituras: orçamentos (cliente do demo e cliente novo cadastrado
// pelo arquivo), um pedido, um com produto e outro com vendedor que não existem no SAX (ficam com erro); na 2ª leitura
// um orçamento vira pedido (finalizado no SAX) e outro é cancelado na Demander (cancelado no SAX).
// Etapa 4: parâmetro da API fictício "Demander (pronta entrega)" (usuário e senha fictícios, só a empresa 1) e um pedido
// enviado pelo simulador como a pronta entrega da Demander (importado e faturado na hora).
// Sozinho: node demo/dados/demander.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_DEMANDER || 3083;
const URL_DEMANDER = `http://127.0.0.1:${PORTA}`;
const STATUS_ORCAMENTO = 1;
const STATUS_PEDIDO = 2;
const PARAMETRO_PRONTA_ENTREGA = { descricao: 'Demander (pronta entrega)', usuario: 'demander-demo', senha: 'senha-ficticia-demo' };

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.log(texto);
}

async function limpar() {
  const T = u.T;
  const orcas = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE DEMANDER = 'S'`).catch(() => []);
  if (orcas.length) {
    const ids = orcas.map((o) => Number(o.c)).join(',');
    for (const t of ['pro_orca', 'par_orca', 'ser_orca', 'obs_orc']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${ids})`).catch(() => {});
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${ids})`);
  }
  for (const [b, t] of [['principal', 'pedido_demander'], ['xlog', 'log_demander']]) {
    if (await u.existeTabela(b, t)) await u.sql(`DELETE FROM ${T(b, t)}`);
  }
  await u.sql(`DELETE FROM ${T('principal', 'demander_tipo_pedido')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'faturamento_pedido_demander')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'integracao_demander')}`);
  const params = await u.sql(`SELECT ID id FROM ${T('principal', 'parametro_api_sax')} WHERE DESCRICAO = ?`, [PARAMETRO_PRONTA_ENTREGA.descricao]).catch(() => []);
  for (const { id } of params) {
    await u.sql(`DELETE FROM ${T('principal', 'parametro_api_sax_empresas')} WHERE PARAMETRO_API_SAX_ID = ?`, [id]).catch(() => {});
    await u.sql(`DELETE FROM ${T('principal', 'parametro_api_sax')} WHERE ID = ?`, [id]);
  }
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET DEMANDER_ID = NULL WHERE DEMANDER_ID IS NOT NULL`).catch(() => {});
}

async function simulador(rota, corpo) {
  const r = await fetch(`${URL_DEMANDER}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.json();
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'pedido_demander'))) { aviso(ctx, 'Demander: rode antes o scripts_banco/script_integracao_demander.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_demander')}`);
  if (existe.qtd > 0) { aviso(ctx, 'Demander: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try {
    await fetch(`${URL_DEMANDER}/_simulador/reiniciar`, { method: 'POST' });
  } catch (e) { aviso(ctx, `Demander: simulador fora do ar em ${URL_DEMANDER} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../demander_simulado');

  const [setor] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const vendedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
  const [tabela] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [tipoReceb] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 1`);
  const formas = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_fpgt')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY (NUM_PARCELAS > 1) DESC, CODIGO LIMIT 2`);
  const tipos = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tipos_pedidos')} WHERE IFNULL(ATIVO, 1) <> 0 ORDER BY CODIGO LIMIT 2`);
  const status = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_status')} ORDER BY CODIGO LIMIT 2`);
  const [transportadora] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const produtos = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(BLOQ_RECALC, 'N') <> 'S' ORDER BY CODIGO LIMIT 3`);
  const [cliente] = await u.sql(`SELECT CODIGO c, TRIM(CPF) doc FROM ${T('publico', 'cad_clie')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND TRIM(IFNULL(CPF, '')) <> ''
    AND TRIM(IFNULL(ENDERECO, '')) <> '' ORDER BY CODIGO LIMIT 1`);
  const [municipio] = await u.sql(`SELECT ID id FROM ${T('publico', 'municipios')} WHERE CODIGO_IBGE = '4106902' LIMIT 1`).catch(() => []);
  if (!setor || vendedores.length < 1 || !tabela || !tipoReceb || !formas.length || produtos.length < 3 || !cliente) {
    aviso(ctx, 'Demander: o demo precisa de setor, vendedor, tabela de preços, tipo de recebimento, forma de pagamento, 3 produtos e um cliente com endereço');
    return 0;
  }
  const [tr] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  // Etapa 3: faturamento automático pela série de NF-e da empresa 1, com uma transação própria do demo que não confere a
  // separação (cópia da transação de venda). Só "Faturar": a transmissão não é disparada pelo gerador.
  const [serieNfe] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'series')} WHERE FILIAL = 1 AND MODELO = '55' ORDER BY CODIGO LIMIT 1`);
  let trFat = null;
  if (tr) {
    const [ja] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND NOME = 'Venda Demander (demo)' LIMIT 1`);
    if (ja) trFat = ja.c;
    else {
      const cols = (await u.sql(`SELECT COLUMN_NAME n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'transacoes'
        ORDER BY ORDINAL_POSITION`, [`${u.PREFIXO}_principal`])).map((x) => x.n).filter((c) => c !== 'ID');
      const [mx] = await u.sql(`SELECT MAX(CODIGO) + 1 c FROM ${T('principal', 'transacoes')}`);
      const sel = cols.map((c) => (c === 'CODIGO' ? `${Number(mx.c)}` : c === 'NOME' ? "'Venda Demander (demo)'" : c === 'VERIF_SEPAR_PROD' ? "'N'" : `\`${c}\``));
      await u.sql(`INSERT INTO ${T('principal', 'transacoes')} (${cols.map((c) => `\`${c}\``).join(', ')}) SELECT ${sel.join(', ')} FROM ${T('principal', 'transacoes')} WHERE CODIGO = ?`, [tr.c]);
      trFat = Number(mx.c);
    }
  }
  if (tr) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET transacao_venda = ? WHERE empresa_id = 1 AND IFNULL(transacao_venda, 0) = 0`, [tr.c]);

  // Empresa 1: 1ª gravação desligada (endereço e token), 2ª liga, passa para o SAX Web e escolhe as regras
  await u.api('PUT', '/integracao/demander/empresa/1', { ativo: 'N', url: `${URL_DEMANDER}/exportacao_dados.php`, token: sim.TOKEN });
  const desde = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  await u.api('PUT', '/integracao/demander/empresa/1', {
    ativo: 'S', processado_por: 'WEB', ultima_leitura: desde, importar_orcamentos: 'S', importar_pedidos: 'S', orcamento_para_pedido: 'S',
    pedido_para_cancelado: 'S', separar_automaticamente: 'N', status_orcamento_demander: STATUS_ORCAMENTO, status_pedido_demander: STATUS_PEDIDO,
    setor_estoque_id: setor.c, status_pedido_id: status[0] ? status[0].c : null, transportadora_do_cliente: 'N', tabela_preco_padrao_id: tabela.c,
    observacao_interna: 'OBSERVACAO_2', observacao_cliente: 'OBSERVACAO_1', observacao_integracao: 'NAO_IMPORTAR',
    tipos_pedido: tipos.length > 1 && status.length > 1 ? [{ tipo_pedido_id: tipos[1].c, status_id: status[1].c }] : [],
    aviso_faturamento: 'S',
    faturamentos: trFat && serieNfe ? [{ empresa_id: 1, faturar: 'FATURAR', transacao_id: trFat, serie_id: serieNfe.c, plano_financeiro_id: null }] : [],
  });
  const teste = await u.api('POST', '/integracao/demander/testar', { empresa_id: 1 }, { tolerar: true });
  if (!teste || !teste.ok) aviso(ctx, `Demander: o teste de acesso ao simulador falhou (${teste && teste.message})`);

  const vend = vendedores[0].c;
  const base = { forma_pagamento: tipoReceb.c, condicao_pagamento: formas[0].c, vendedor: vend, lista_preco: tabela.c, transportadora: transportadora ? transportadora.c : '' };
  const clienteDemo = { codigo: 8101, documento: cliente.doc, razao: 'Cliente do demo', fantasia: 'Cliente do demo', endereco: 'Rua Fictícia', numero: 10, bairro: 'Centro', cep: '80000-000', uf: 'PR' };
  // CNPJ fictício que ainda não existe no demo (o cliente é cadastrado pelo arquivo da Demander)
  let cnpjNovo = u.cnpj();
  for (let i = 0; i < 50; i += 1) {
    const [ja] = await u.sql(`SELECT 1 x FROM ${T('publico', 'cad_clie')} WHERE REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', '') = ?`, [cnpjNovo.replace(/\D/g, '')]);
    if (!ja) break;
    cnpjNovo = u.cnpj();
  }
  const clienteNovo = {
    codigo: 8102, documento: cnpjNovo, razao: 'Distribuidora Horizonte Ficticia Ltda', fantasia: 'Horizonte Distribuidora', endereco: 'Avenida das Palmeiras',
    numero: 845, complemento: 'Sala 3', bairro: 'Jardim América', cep: '80010-000', uf: 'PR', cidade: municipio ? municipio.id : 4106902, telefone: '(00)0000-0000',
    celular: '(41) 99876-5432', email: 'compras@horizonte.exemplo.com.br', ie: 'ISENTO',
  };
  const it = (i, quantidade, unitario, desconto = 0) => ({
    produto: produtos[i].c, quantidade, unitario_sem_desconto: unitario, unitario_com_desconto: Math.round(unitario * (1 - desconto) * 100) / 100, unitario_lista: unitario,
  });
  const orc1 = await simulador('/_simulador/pedido', {
    ...base, status: STATUS_ORCAMENTO, cliente: clienteDemo, itens: [it(0, 4, 32.5, 0.05), it(1, 2, 118)],
    observacao_interna: 'Conferir prazo com o comprador', observacao_cliente: 'Entregar no período da manhã',
  });
  const orc2 = await simulador('/_simulador/pedido', {
    ...base, status: STATUS_ORCAMENTO, condicao_pagamento: (formas[1] || formas[0]).c, cliente: clienteNovo, frete: 25, itens: [it(2, 10, 14.9)],
    tipo_pedido: tipos[1] ? tipos[1].c : 0,
  });
  await simulador('/_simulador/pedido', { ...base, status: STATUS_PEDIDO, cliente: clienteDemo, itens: [it(1, 1, 118)] });
  await simulador('/_simulador/pedido', { ...base, status: STATUS_ORCAMENTO, cliente: clienteDemo, itens: [{ produto: 999991, quantidade: 1, unitario: 50 }, it(0, 1, 32.5)] });
  await simulador('/_simulador/pedido', { ...base, status: STATUS_ORCAMENTO, vendedor: 99991, cliente: clienteDemo, itens: [it(0, 2, 32.5)] });
  const cancelar = await simulador('/_simulador/pedido', { ...base, status: STATUS_ORCAMENTO, cliente: clienteDemo, itens: [it(2, 3, 14.9)] });

  const r1 = await u.api('POST', '/integracao/demander/empresa/1/sincronizar', {}, { tolerar: true });
  // Na Demander: um orçamento vira pedido e outro é cancelado; a 2ª leitura finaliza e cancela no SAX
  await new Promise((ok) => setTimeout(ok, 1100));
  await simulador(`/_simulador/pedido/${orc1.numero}`, { status: STATUS_PEDIDO });
  await simulador(`/_simulador/pedido/${cancelar.numero}`, { cancelado: true });
  const r2 = await u.api('POST', '/integracao/demander/empresa/1/sincronizar', {}, { tolerar: true });
  if (!ctx || !ctx.avisos) console.log('Demander:', r1 && r1.message, '|', r2 && r2.message, '| orçamento', orc2.numero);

  // Etapa 4: pronta entrega — parâmetro da API fictício (só a empresa 1) e um pedido enviado pelo simulador
  const tok = () => Array.from({ length: 25 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
  const PE = PARAMETRO_PRONTA_ENTREGA;
  const ins = await u.sql(`INSERT INTO ${T('principal', 'parametro_api_sax')} (TOKEN, DESCRICAO, ATIVO, PERMITIR_TODAS_EMPRESAS, PERMITIR_SEM_EMPRESAS, USERNAME, PASSWORD)
    VALUES (?, ?, 'S', 'N', 'N', ?, ?)`, [`${tok()}.${tok()}`, PE.descricao, PE.usuario, PE.senha]);
  await u.sql(`INSERT INTO ${T('principal', 'parametro_api_sax_empresas')} (EMPRESA_ID, PARAMETRO_API_SAX_ID) VALUES (1, ?)`, [ins.insertId]);
  const pronta = await simulador('/_simulador/pedido', { ...base, status: STATUS_PEDIDO, cliente: clienteDemo, itens: [it(0, 2, 32.5), it(2, 1, 14.9)], ordem_compra: 'OC-PE-001' });
  const envio = await simulador('/_simulador/pronta-entrega', { destino: `${u.API}/integracao/demander/pronta-entrega`, usuario: PE.usuario, senha: PE.senha, numero: pronta.numero });
  if (!envio || envio.status !== 200) aviso(ctx, `Demander: a pronta entrega respondeu ${envio && envio.status}: ${JSON.stringify(envio && envio.corpo).slice(0, 200)}`);
  else if (!ctx || !ctx.avisos) console.log('Demander: pronta entrega', pronta.numero, '→', envio.corpo.retorno, envio.corpo.mensagem || '');

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('principal', 'integracao_demander')}) empresas, (SELECT COUNT(*) FROM ${T('xlog', 'log_demander')}) chamadas,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_demander')}) pedidos, (SELECT COUNT(*) FROM ${T('principal', 'pedido_demander')} WHERE SITUACAO = 'COM_ERRO') erros,
    (SELECT COUNT(*) FROM ${T('principal', 'cad_orca')} WHERE DEMANDER = 'S') no_sax,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_demander')} WHERE NOTA_ID IS NOT NULL) faturados,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_demander')} WHERE ORIGEM = 'PRONTA_ENTREGA') pronta_entrega`);
  if (ctx && ctx.contagem) ctx.contagem['Demander (empresas/chamadas/pedidos/erros/no SAX/faturados/pronta entrega)'] = `${r.empresas}/${r.chamadas}/${r.pedidos}/${r.erros}/${r.no_sax}/${r.faturados}/${r.pronta_entrega}`;
  else console.log('Demander:', r, teste && teste.ok ? 'acesso ok' : 'acesso com falha');
  return Number(r.empresas) || 0;
}

module.exports = { gerar, limpar, URL_DEMANDER };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Demander: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
