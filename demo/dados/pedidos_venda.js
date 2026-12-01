// Vendas: orçamentos, ordens de serviço e pedidos (cad_orca, pro_orca, par_orca) para as telas de Vendas do SAX Web.
// Tudo fictício. Os registros nascem em aberto e as decisões (aprovar, reprovar, cancelar, status) passam pela
// API demo, para o histórico ter alterações reais; o faturamento e a separação são simulados direto no banco
// (servem para mostrar os bloqueios de estorno, cancelamento e exclusão).
// Sozinho: node demo/dados/pedidos_venda.js [--limpar | --completar | --marcar]   (precisa da API demo no ar)
//   --marcar: só as marcações do "Mais ações" (destaque, pronta-entrega, aprovado pelo cliente) nos registros já gerados
const u = require('./util');

// [produto, unidade, preço de venda]
const PRODUTOS = {
  1: ['SC', 42.9], 2: ['SC', 24.5], 4: ['UN', 21.9], 8: ['UN', 4.35], 9: ['BR', 29.9], 11: ['UN', 2.6], 12: ['UN', 64.9],
  14: ['RL', 349.0], 15: ['UN', 59.9], 17: ['UN', 12.9], 18: ['UN', 9.9], 21: ['UN', 39.9], 25: ['GL', 109.9], 27: ['UN', 32.5],
  28: ['SC', 79.9], 29: ['KG', 22.9], 31: ['UN', 89.9], 33: ['UN', 689.0], 34: ['UN', 159.0], 35: ['UN', 129.9], 36: ['CX', 119.9],
  40: ['UN', 89.0], 41: ['GL', 149.9], 42: ['LT', 489.0],
};

// [tipo (1 orçamento / 3 OS), cliente, vendedor, dias desde o cadastro, forma de pagamento, tipo de pedido, status,
//  itens [produto, quantidade, desconto], destino, motivo, empresa (1 se omitida)]
// destino: aberto | reprovar | aprovar | faturar | faturar_parcial | separar | cancelar
const REGISTROS = [
  [1, 2, 2, 1, 3, 3, 12, [[1, 80, 0], [2, 40, 0], [8, 600, 120]], 'aberto'],
  [1, 3, 4, 2, 1, 1, 1, [[41, 4, 0], [27, 2, 0]], 'aberto'],
  [1, 7, 2, 4, 4, 3, 5, [[14, 6, 0], [15, 12, 0], [17, 40, 0], [18, 25, 0]], 'aberto'],
  [1, 8, 5, 6, 2, 5, 12, [[33, 1, 0], [34, 1, 0], [35, 1, 10]], 'aberto'],
  [1, 12, 4, 9, 3, 2, 1, [[9, 30, 0], [11, 120, 0], [12, 4, 0]], 'aberto'],
  [1, 5, 5, 12, 1, 1, 0, [[36, 22, 0], [4, 10, 0]], 'aberto'],
  [1, 10, 2, 15, 1, 5, 13, [[25, 3, 0]], 'reprovar', 'Cliente fechou com outra loja pelo preço.'],
  [1, 4, 4, 20, 3, 2, 2, [[28, 10, 0], [41, 6, 0], [27, 4, 0]], 'aprovar'],
  [1, 9, 2, 18, 2, 2, 3, [[14, 4, 0], [15, 8, 0], [40, 6, 0]], 'separar'],
  [1, 2, 2, 35, 4, 3, 7, [[1, 120, 0], [8, 900, 180], [29, 15, 0]], 'faturar'],
  [1, 11, 5, 28, 1, 1, 7, [[31, 2, 0], [21, 1, 0]], 'faturar'],
  [1, 7, 4, 24, 3, 3, 3, [[42, 5, 0], [28, 8, 0]], 'faturar_parcial'],
  [1, 6, 5, 10, 2, 2, 2, [[33, 2, 0], [34, 2, 0]], 'cancelar', 'Obra do cliente foi adiada sem previsão.'],
  [3, 1, 4, 3, 1, 0, 1, [[35, 1, 0], [17, 2, 0]], 'aberto'],
  [3, 8, 2, 7, 1, 0, 5, [[12, 2, 0], [11, 6, 0]], 'aberto'],
  [3, 3, 4, 14, 2, 0, 2, [[15, 2, 0], [14, 1, 0]], 'aprovar'],
  // Orçamento da empresa 2 (Exemplo Londrina), para os bloqueios por empresa não liberada (etiquetas, Rafael)
  [1, 6, 2, 5, 1, 1, 1, [[4, 6, 0], [17, 10, 0]], 'aberto', undefined, 2],
];

// Marcações do "Mais ações" (pela API, para o histórico): índice em REGISTROS -> ações. Destacado e aprovado pelo cliente
// num orçamento em aberto, pronta-entrega noutro, uma OS aprovada pelo cliente e um pedido destacado e em pronta-entrega.
const MARCACOES = {
  0: ['destacar', 'aprovado_cliente'],
  2: ['pronta_entrega'],
  3: ['aprovado_cliente'],
  7: ['destacar', 'pronta_entrega'],
  13: ['aprovado_cliente'],
};

async function marcarRegistro(codigo, marcas) {
  for (const m of marcas) {
    if (m === 'destacar') await u.api('PUT', `/pedidos_venda/${codigo}/destacar`, { destacar: 'S' }, { tolerar: true });
    if (m === 'pronta_entrega') await u.api('PUT', `/pedidos_venda/${codigo}/pronta_entrega`, { pronta_entrega: 'S' }, { tolerar: true });
    if (m === 'aprovado_cliente') await u.api('POST', `/pedidos_venda/${codigo}/aprovacao_cliente`, undefined, { tolerar: true });
  }
}

/** --marcar: as marcações nos registros já gerados (localizados por tipo, cliente e itens de REGISTROS). */
async function marcar() {
  const T = u.T;
  let qtd = 0;
  for (const [indice, marcas] of Object.entries(MARCACOES)) {
    const [tipo, cliente, , , , , , itens] = REGISTROS[Number(indice)];
    const [r] = await u.sql(`SELECT c.CODIGO FROM ${T('principal', 'cad_orca')} c
       WHERE c.TIPO = ? AND c.CLIENTE = ? AND (SELECT COUNT(*) FROM ${T('principal', 'pro_orca')} p WHERE p.ORCAMENTO = c.CODIGO) = ?
         AND EXISTS (SELECT 1 FROM ${T('principal', 'pro_orca')} p WHERE p.ORCAMENTO = c.CODIGO AND p.SEQUENCIA = 1 AND p.PRODUTO = ?)
       ORDER BY c.CODIGO LIMIT 1`, [String(tipo), cliente, itens.length, itens[0][0]]);
    if (!r) continue;
    await marcarRegistro(r.CODIGO, marcas);
    qtd++;
  }
  return qtd;
}

// Tipos de OS (o catálogo do demo vem vazio) e o tipo de cada OS de REGISTROS, na ordem em que aparecem
const TIPOS_OS = [['Instalação', 'N', 'N'], ['Manutenção corretiva', 'S', 'N'], ['Manutenção preventiva', 'N', 'N'], ['Visita técnica', 'N', 'N']];
const TIPO_DAS_OS = ['Instalação', 'Manutenção corretiva', 'Instalação'];
// Setor de estoque do cabeçalho e dos itens (como nos pedidos reais): Loja, e Depósito para os itens de sacos e rolos
const SETOR_LOJA = 'Loja';
const SETOR_DEPOSITO = 'Depósito';

/** Cria os tipos de OS que faltam e devolve { descrição: código }. */
async function tiposOs() {
  const T = u.T;
  const existentes = await u.sql(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO FROM ${T('publico', 'tipos_os')}`);
  for (const [descricao, laudo, status] of TIPOS_OS) {
    if (!existentes.some((e) => e.DESCRICAO === descricao)) {
      await u.inserir('publico', 'tipos_os', [{ DESCRICAO: descricao, EXIGIR_LAUDO: laudo, EXIGIR_STATUS: status }]);
    }
  }
  return Object.fromEntries((await u.sql(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO FROM ${T('publico', 'tipos_os')}`)).map((t) => [t.DESCRICAO, t.CODIGO]));
}

async function setores() {
  const linhas = await u.sql(`SELECT CODIGO, TRIM(NOME) NOME FROM ${u.T('principal', 'setores')}`);
  const por = Object.fromEntries(linhas.map((l) => [l.NOME, l.CODIGO]));
  const loja = por[SETOR_LOJA] || (linhas[0] && linhas[0].CODIGO) || 0;
  return { loja, deposito: por[SETOR_DEPOSITO] || loja };
}

/**
 * Completa o que o demo não tinha nos registros já gerados (tipos de OS, tipo de cada OS e setores), sem recriar as
 * vendas: node demo/dados/pedidos_venda.js --completar
 */
async function completar() {
  const T = u.T;
  const tipos = await tiposOs();
  const { loja, deposito } = await setores();
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SETOR = ? WHERE IFNULL(SETOR, 0) = 0`, [loja]);
  await u.sql(`UPDATE ${T('principal', 'pro_orca')} p JOIN ${T('principal', 'cad_orca')} c ON c.CODIGO = p.ORCAMENTO
      SET p.SETOR_ESTOQUE_ID = IF(p.UNIDADE IN ('SC', 'RL'), ?, c.SETOR) WHERE IFNULL(p.SETOR_ESTOQUE_ID, 0) = 0`, [deposito]);
  const os = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE TIPO = '3' AND IFNULL(TIPO_OS, 0) = 0 ORDER BY CODIGO`);
  for (const [i, o] of os.entries()) {
    await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET TIPO_OS = ? WHERE CODIGO = ?`, [tipos[TIPO_DAS_OS[i % TIPO_DAS_OS.length]], o.CODIGO]);
  }
  return { tipos: Object.keys(tipos).length, os: os.length };
}

// Parcelas por forma de pagamento: [quantidade, dias da primeira, intervalo]
const PAGAMENTOS = { 1: [1, 0, 0], 2: [1, 30, 0], 3: [2, 30, 30], 4: [3, 30, 30], 6: [1, 28, 0] };
const RECEBIMENTO = { 1: 3, 2: 2, 3: 2, 4: 2, 6: 2 }; // PIX à vista, boleto a prazo

const arred = (v) => Math.round(v * 100) / 100;

/**
 * Transação de venda de cada empresa (a padrão dos Parâmetros da empresa; sem ela, a primeira "Venda..." da empresa):
 * gravada no registro para o "Finalizar" da API (que exige a transação) funcionar também na empresa 2, que não tem padrão.
 */
async function transacoesDeVenda() {
  const T = u.T;
  const padrao = await u.sql(`SELECT empresa_id f, transacao_venda t FROM ${T('principal', 'empresa_parametros')}`).catch(() => []);
  const vendas = await u.sql(`SELECT FILIAL f, MIN(CODIGO) t FROM ${T('principal', 'transacoes')} WHERE TRIM(NOME) LIKE 'Venda%' GROUP BY FILIAL`).catch(() => []);
  const mapa = new Map(vendas.map((l) => [Number(l.f), Number(l.t)]));
  padrao.forEach((l) => { if (Number(l.t) > 0) mapa.set(Number(l.f), Number(l.t)); });
  return mapa;
}

/** Parcelas do registro com o total informado (as mesmas regras da geração). */
async function gravarParcelas(codigo, total, forma, cadastro) {
  const T = u.T;
  const [qtdeParc, primeira, intervalo] = PAGAMENTOS[forma] || [1, 0, 0];
  const valor = arred(total / qtdeParc);
  await u.sql(`DELETE FROM ${T('principal', 'par_orca')} WHERE ORCAMENTO = ?`, [codigo]);
  await u.inserir('principal', 'par_orca', Array.from({ length: qtdeParc }, (_, i) => ({
    ORCAMENTO: codigo, PARCELA: i + 1, VENCIMENTO: somaDias(cadastro, primeira + intervalo * i), TIPO_RECEB: RECEBIMENTO[forma] || 2, FATURADO: 'N',
    VALOR: i === qtdeParc - 1 ? arred(total - valor * (qtdeParc - 1)) : valor,
  })));
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET QTDE_PARCELAS = ? WHERE CODIGO = ?`, [qtdeParc, codigo]);
}

/**
 * "Finalizar (virar pedido)" pela API, com as conferências da tela (transação, parcelas × total, desconto do vendedor).
 * Se a API recusar as parcelas (o total dela inclui os impostos), salva sem parcelas para ela recalcular o total, gera
 * as parcelas com esse total e tenta de novo. Devolve true se finalizou; senão avisa na hora (e no resumo do gerador).
 */
async function finalizar(codigo, { indice, forma, cadastro }) {
  const tentar = () => u.api('POST', `/pedidos_venda/${codigo}/aprovar`, {}).then(() => null, (e) => e.message);
  let erro = await tentar();
  if (erro && / -> 422: /.test(erro) && /parcelas|forma de pagamento/i.test(erro) && !/autorizacao_desconto/.test(erro)) {
    const salvo = await u.api('PUT', `/pedidos_venda/${codigo}`, { parcelas: [] }).catch((e) => ({ erro: e.message }));
    if (salvo && !salvo.erro && Number(salvo.total_geral) > 0) {
      await gravarParcelas(codigo, Number(salvo.total_geral), forma, cadastro);
      erro = await tentar();
    } else if (salvo && salvo.erro) erro = `${erro} | recálculo do total: ${salvo.erro}`;
  }
  if (!erro) return true;
  const aviso = `pedidos de venda: o registro ${indice + 1} (código ${codigo}) NÃO foi finalizado e ficou em aberto: ${erro}`;
  console.warn('  ! ' + aviso);
  u.falhas.push(aviso);
  return false;
}
const somaDias = (data, n) => { const d = new Date(data + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };

async function limpar() {
  const T = u.T;
  for (const t of ['pro_orca', 'ser_orca', 'par_orca', 'obs_orc', 'fotos_laudo', 'laudo_orca']) await u.sql(`DELETE FROM ${T('principal', t)}`);
  await u.sql(`DELETE FROM ${T('principal', 'cad_orca')}`);
  await u.sql(`DELETE FROM ${T('xlog', 'log_status')}`);
  await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'cad_orca'`).catch(() => {});
}

async function gerar(ctx) {
  const T = u.T;
  const [existentes] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cad_orca')}`);
  if (existentes.qtd > 0) {
    const aviso = 'pedidos de venda: já existem registros em cad_orca; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const tipos = await tiposOs();
  const { loja, deposito } = await setores();
  let ordemOs = 0;
  const transacoes = await transacoesDeVenda();
  const clientes = new Map((await u.sql(`SELECT CODIGO, ENDERECO, NUMERO, BAIRRO, CIDADE, ESTADO, CEP, TRIM(APELIDO) APELIDO FROM ${T('publico', 'cad_clie')}`)).map((c) => [c.CODIGO, c]));
  let qtd = 0;

  for (const [indice, [tipo, cliente, vendedor, dias, forma, tipoPedido, status, itens, destino, motivo, filial = 1]] of REGISTROS.entries()) {
    const cli = clientes.get(cliente) || {};
    const cadastro = u.dia(-dias);
    const linhas = itens.map(([produto, quantidade, desconto], i) => {
      const [unidade, preco] = PRODUTOS[produto];
      return { ORCAMENTO: 0, SEQUENCIA: i + 1, PRODUTO: produto, UNIDADE: unidade, SETOR_ESTOQUE_ID: ['SC', 'RL'].includes(unidade) ? deposito : loja,
        ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1, QUANTIDADE: quantidade,
        UNITARIO: preco, UNIT_ORIG: preco, PRECO_TABELA: preco, DESCONTO: desconto, TOTAL_LIQ: arred(quantidade * preco - desconto), APROVADO: 'P' };
    });
    const totalProdutos = arred(linhas.reduce((s, l) => s + l.QUANTIDADE * l.UNITARIO, 0));
    const descontos = arred(linhas.reduce((s, l) => s + l.DESCONTO, 0));
    const frete = tipo === 1 && totalProdutos > 2000 ? 80 : 0;
    const total = arred(totalProdutos - descontos + frete);
    const [qtdeParc, primeira, intervalo] = PAGAMENTOS[forma] || [1, 0, 0];

    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = ?, FILIAL = ?, CLIENTE = ?, VENDEDOR = ?, SITUACAO = 'EA', STATUS = ?,
        DATA_CADASTRO = ?, HORA_CADASTRO = ?, DATA_VALIDADE = ?, PREVISAO_ENTREGA = ?, FORMA_PAGAMENTO = ?, TIPO_PEDIDO = ?,
        QTDE_PARCELAS = ?, DIAS_PRIMEIRA = ?, INTERVALO_PARCELAS = ?, TOTAL_PRODUTOS = ?, DESC_PROD = ?, VALOR_FRETE = ?, TOTAL_GERAL = ?,
        VAL_PROD_MANIP = ?, FRETE = ?, ENDERECO_CLI = ?, NUMERO_CLI = ?, BAIRRO_CLI = ?, CIDADE_CLI = ?, ESTADO_CLI = ?, CEP_CLI = ?,
        CONTATO = ?, EXT_INT_OS = ?, TECNICO_ORCAMENTO_OS_ID = ?, TECNICO_EXECUCAO_OS_ID = ?, DATA_INICIO = ?, LIG_ID_USUARIO = ?,
        SIT_SEPAR = 'N', OBSERVACOES = ?, OBSERVACOES2 = '', SETOR = ?, TIPO_OS = ?, TRANSACAO = ?`,
    [String(tipo), filial, cliente, vendedor, status, cadastro, '09:' + String(10 + dias).padStart(2, '0') + ':00', somaDias(cadastro, 15), somaDias(cadastro, tipo === 3 ? 5 : 7),
      forma, tipoPedido, qtdeParc, primeira, intervalo, totalProdutos, descontos, frete, total, totalProdutos, frete ? 'C' : 'S',
      cli.ENDERECO || '', cli.NUMERO || '', cli.BAIRRO || '', cli.CIDADE || '', cli.ESTADO || '', cli.CEP || '', cli.APELIDO || '',
      tipo === 3 ? 'E' : 'I', tipo === 3 ? vendedor : 0, tipo === 3 ? vendedor : 0, tipo === 3 ? cadastro : '0000-00-00', vendedor,
      tipo === 3 ? 'Atendimento no endereço do cliente. Levar escada e multímetro.' : '',
      loja, tipo === 3 ? tipos[TIPO_DAS_OS[ordemOs++ % TIPO_DAS_OS.length]] || 0 : 0, transacoes.get(filial) || 0]);
    const codigo = r.insertId;
    await u.inserir('principal', 'pro_orca', linhas.map((l) => ({ ...l, ORCAMENTO: codigo })));
    await gravarParcelas(codigo, total, forma, cadastro);

    // Decisões pela API (auditoria e observações reais)
    if (destino === 'reprovar') await u.api('POST', `/pedidos_venda/${codigo}/reprovar`, { motivo }, { tolerar: true });
    // Sem finalizar, o registro fica em aberto e os passos seguintes (separar, faturar, cancelar, status) não são feitos
    if (['aprovar', 'separar', 'faturar', 'faturar_parcial', 'cancelar'].includes(destino)
      && !(await finalizar(codigo, { indice, forma, cadastro }))) {
      if (MARCACOES[indice]) await marcarRegistro(codigo, MARCACOES[indice]);
      qtd++;
      continue;
    }
    if (['aprovar', 'separar', 'faturar', 'faturar_parcial', 'cancelar'].includes(destino)) {
      // Aprovado no dia seguinte ao cadastro (a API grava a data de hoje)
      const aprovado = somaDias(cadastro, 1);
      await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET DATA_PEDIDO = ?, DATA_APROV = ? WHERE CODIGO = ?`, [aprovado, aprovado, codigo]);
    }
    if (destino === 'cancelar') await u.api('POST', `/pedidos_venda/${codigo}/cancelar`, { motivo }, { tolerar: true });
    if (destino === 'separar') {
      await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QTDE_SEPARADA = QUANTIDADE WHERE ORCAMENTO = ?`, [codigo]);
      await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SIT_SEPAR = 'I' WHERE CODIGO = ?`, [codigo]);
    }
    if (destino === 'faturar' || destino === 'faturar_parcial') {
      const parcial = destino === 'faturar_parcial';
      await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QTDE_SEPARADA = QUANTIDADE, QTDE_FATURADA = ${parcial ? 'IF(SEQUENCIA = 1, QUANTIDADE, 0)' : 'QUANTIDADE'} WHERE ORCAMENTO = ?`, [codigo]);
      await u.sql(`UPDATE ${T('principal', 'par_orca')} SET FATURADO = ${parcial ? "IF(PARCELA = 1, 'S', 'N')" : "'S'"} WHERE ORCAMENTO = ?`, [codigo]);
      await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SITUACAO = ?, SIT_SEPAR = 'I' WHERE CODIGO = ?`, [parcial ? 'FP' : 'FI', codigo]);
    }
    // Troca de status pela API para o histórico (log_status)
    const novoStatus = { separar: 4, faturar: 9, faturar_parcial: 7, aprovar: 2 }[destino];
    if (novoStatus) await u.api('PUT', `/pedidos_venda/${codigo}/status`, { status: novoStatus }, { tolerar: true });
    if (MARCACOES[indice]) await marcarRegistro(codigo, MARCACOES[indice]);
    qtd++;
  }
  if (ctx && ctx.contagem) ctx.contagem['Orçamentos, OS e pedidos de venda'] = qtd;
  return qtd;
}

module.exports = { gerar, completar, marcar, finalizar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    await u.prepararApi();
    if (process.argv.includes('--marcar')) {
      console.log('pedidos de venda: marcados', await marcar());
      if (u.falhas.length) u.falhas.forEach((f) => console.log('  ! ' + f));
      return;
    }
    if (process.argv.includes('--completar')) {
      console.log('pedidos de venda: completado', await completar());
      return;
    }
    if (process.argv.includes('--limpar')) await limpar();
    const qtd = await gerar();
    console.log(`pedidos de venda: ${qtd} registros gerados`);
    if (u.falhas.length) u.falhas.forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
