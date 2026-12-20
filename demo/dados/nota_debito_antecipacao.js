// Vendas > Notas de débito de antecipações (Reforma Tributária, chamado 52508), na empresa 1:
//   - transação "Nota de débito - pagamento antecipado" (cópia da Bonificação pela API, marcada como PAGAMENTO_ANTECIPADO;
//     a API liga "Calcular tributos" nela)
//     e os parâmetros da empresa (início há 60 dias, essa transação e a série de NF-e), pela API;
//   - pedido A da Marcenaria Veio da Madeira (cliente 22) com duas antecipações pelo crédito manual de antecipação
//     (API): uma recebida há 8 dias, ainda pendente e com o prazo vencido (a data é recuada no banco depois de criada,
//     porque o crédito manual é sempre de hoje), e uma de hoje, que o faturamento do pedido em até 5 dias dispensa;
//   - pedido B da Larissa Albuquerque Lacerda (cliente 20) com uma antecipação de hoje e a nota de débito já emitida
//     pela API (fica sem transmitir, como sai da tela).
// Rodar depois de pedidos_venda.js (usa finalizar). Sem o script do banco (script_nota_debito_antecipado.sql) só avisa.
// Reexecutável: os pedidos em aberto são achados pela marca nas observações e as antecipações não são criadas de novo;
// pedido já faturado no teste da tela ganha um novo, com as antecipações de novo.
// Sozinho: node demo/dados/nota_debito_antecipacao.js  (API demo no ar)
const u = require('./util');
const { finalizar } = require('./pedidos_venda');

const MARCA = 'Demo: nota de débito';
const NOME_TRANSACAO = 'Nota de débito - pagamento antecipado';
// [chave, cliente, vendedor, itens [produto, unidade, quantidade, preço], antecipações [[valor, dias atrás]], emitir?]
const PEDIDOS = [
  ['A', 22, 2, [[4, 'UN', 40, 21.9], [17, 'UN', 30, 12.9], [15, 'UN', 6, 59.9]], [[500, 8], [350, 0]], false],
  ['B', 20, 4, [[18, 'UN', 25, 9.9], [21, 'UN', 4, 39.9]], [[200, 0]], true],
];
const arred = (v) => Math.round(v * 100) / 100;
const somaDias = (data, n) => { const d = new Date(data + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
// Prazo da nota de débito (o mesmo de services/vendas/nota_debito_antecipacao/regras.js)
const prazo = (data) => {
  const mais5 = somaDias(data, 5);
  const [a, m] = data.split('-').map(Number);
  const dia3 = m === 12 ? `${a + 1}-01-03` : `${a}-${String(m + 1).padStart(2, '0')}-03`;
  return mais5 < dia3 ? mais5 : dia3;
};

async function transacaoNotaDebito() {
  const T = u.T;
  const [ja] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO_NOTA_DEBITO = 'PAGAMENTO_ANTECIPADO' ORDER BY CODIGO LIMIT 1`);
  if (ja) return Number(ja.CODIGO);
  const [origem] = await u.sql(`SELECT ID FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'O' AND ENT_SAI = 'S' AND CLI_FOR = 'C' AND PRODUTOS = 'S'
    ORDER BY TRIM(NOME) = 'Bonificação' DESC, CODIGO LIMIT 1`);
  if (!origem) return 0;
  const copia = await u.api('POST', `/transacoes/${origem.ID}/duplicar`, { nome: NOME_TRANSACAO });
  await u.api('PUT', `/transacoes/${copia.id}`, { tipo_nota_debito: 'PAGAMENTO_ANTECIPADO', natureza: NOME_TRANSACAO });
  return Number(copia.codigo);
}

async function pedido(chave, cliente, vendedor, itens) {
  const T = u.T;
  // O pedido de antes já faturado (teste da tela): nasce outro, com a data e hora na marca
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES LIKE ? AND SITUACAO NOT IN ('FI', 'FT') ORDER BY CODIGO DESC LIMIT 1`, [`${MARCA} ${chave}%`]);
  if (existe) return { codigo: Number(existe.CODIGO), novo: false };
  const [antigo] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES LIKE ? LIMIT 1`, [`${MARCA} ${chave}%`]);
  const obs = antigo ? `${MARCA} ${chave} (${new Date().toISOString().slice(0, 16).replace('T', ' ')})` : `${MARCA} ${chave}`;
  const [venda] = await u.sql(`SELECT MIN(CODIGO) t FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' AND TRIM(NOME) LIKE 'Venda%'`);
  const [setor] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'setores')} ORDER BY TRIM(NOME) = 'Loja' DESC, CODIGO LIMIT 1`);
  const [c] = await u.sql(`SELECT ENDERECO, NUMERO, BAIRRO, CIDADE, ESTADO, CEP, TRIM(APELIDO) APELIDO FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [cliente]);
  const cadastro = u.dia(-10);
  const total = arred(itens.reduce((s, [, , q, p]) => s + q * p, 0));
  const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '1', FILIAL = 1, CLIENTE = ?, VENDEDOR = ?, SITUACAO = 'EA', STATUS = 1,
      DATA_CADASTRO = ?, HORA_CADASTRO = '09:30:00', DATA_VALIDADE = ?, PREVISAO_ENTREGA = ?, FORMA_PAGAMENTO = 1, TIPO_PEDIDO = 1,
      QTDE_PARCELAS = 1, DIAS_PRIMEIRA = 0, INTERVALO_PARCELAS = 0, TOTAL_PRODUTOS = ?, DESC_PROD = 0, VALOR_FRETE = 0, TOTAL_GERAL = ?,
      VAL_PROD_MANIP = ?, FRETE = 'S', ENDERECO_CLI = ?, NUMERO_CLI = ?, BAIRRO_CLI = ?, CIDADE_CLI = ?, ESTADO_CLI = ?, CEP_CLI = ?,
      CONTATO = ?, LIG_ID_USUARIO = ?, SIT_SEPAR = 'I', OBSERVACOES = ?, OBSERVACOES2 = '', SETOR = ?, TRANSACAO = ?`,
  [cliente, vendedor, cadastro, somaDias(cadastro, 30), somaDias(cadastro, 20), total, total, total,
    (c && c.ENDERECO) || '', (c && c.NUMERO) || '', (c && c.BAIRRO) || '', (c && c.CIDADE) || '', (c && c.ESTADO) || '', (c && c.CEP) || '',
    (c && c.APELIDO) || '', vendedor, obs, setor ? setor.CODIGO : 0, Number(venda && venda.t) || 0]);
  const codigo = r.insertId;
  await u.inserir('principal', 'pro_orca', itens.map(([produto, unidade, quantidade, preco], i) => ({
    ORCAMENTO: codigo, SEQUENCIA: i + 1, PRODUTO: produto, UNIDADE: unidade, SETOR_ESTOQUE_ID: setor ? setor.CODIGO : 0, ITEM_UNID: 1, FATOR_QTDE: 1,
    FATOR_VAL: 1, QUANTIDADE: quantidade, QTDE_SEPARADA: quantidade, UNITARIO: preco, UNIT_ORIG: preco, PRECO_TABELA: preco, DESCONTO: 0,
    TOTAL_LIQ: arred(quantidade * preco), APROVADO: 'P',
  })));
  await u.inserir('principal', 'par_orca', [{ ORCAMENTO: codigo, PARCELA: 1, VENCIMENTO: cadastro, TIPO_RECEB: 3, FATURADO: 'N', VALOR: total }]);
  await u.inserir('principal', 'vend_orca', [{ ORCAMENTO: codigo, VENDEDOR: vendedor, SEQ: 1, COMISSIONADO: 'S' }]);
  await finalizar(codigo, { indice: codigo - 1, forma: 1, cadastro });
  return { codigo, novo: true };
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'nota_debito_antecipacao'))) {
    ctx.avisos.push('Notas de débito de antecipações: aplique scripts_banco/script_nota_debito_antecipado.sql no banco demo antes.');
    return 0;
  }
  const transacao = await transacaoNotaDebito();
  const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} WHERE FILIAL = 1 AND TRIM(MODELO) = '55' ORDER BY CODIGO LIMIT 1`);
  if (!transacao || !serie) {
    ctx.avisos.push('Notas de débito de antecipações: sem transação de saída para cliente ou série de NF-e na empresa 1.');
    return 0;
  }
  await u.api('PUT', '/parametros_sistema/empresa/1', { nota_debito_inicio: u.dia(-60), nota_debito_transacao: transacao, nota_debito_serie: Number(serie.CODIGO) });
  let qtd = 0;
  for (const [chave, cliente, vendedor, itens, antecipacoes, emitir] of PEDIDOS) {
    const p = await pedido(chave, cliente, vendedor, itens);
    const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'nota_debito_antecipacao')} WHERE ORCAMENTO_ID = ?`, [p.codigo]);
    if (Number(ja.qtd)) continue;
    for (const [valor, diasAtras] of antecipacoes) {
      const r = await u.api('POST', '/credito_cliente', {
        cliente, tipo: 'C', valor, historico: `Antecipação do pedido ${p.codigo} (sinal recebido por Pix)`, caracteristica: 'N', antecipacao_pedido: 'S', orcamento: p.codigo,
      }, { tolerar: true });
      const id = r && r.nota_debito && r.nota_debito.id;
      if (!id) { ctx.avisos.push(`Notas de débito: a antecipação do pedido ${p.codigo} não criou a pendência.`); continue; }
      if (diasAtras) {
        // O crédito manual é sempre de hoje: a antecipação antiga tem as datas recuadas (com o prazo recalculado)
        const data = u.dia(-diasAtras);
        await u.sql(`UPDATE ${T('principal', 'nota_debito_antecipacao')} SET DATA_RECEBIMENTO = ?, PRAZO_EMISSAO = ?, CRIADO_EM = CONCAT(?, ' 10:15:00') WHERE ID = ?`, [data, prazo(data), data, id]);
        await u.sql(`UPDATE ${T('financeiro', 'cred_clie')} SET DATA = ? WHERE CODIGO = ?`, [data, r.codigo]);
      }
      if (emitir) await u.api('POST', `/nota_debito_antecipacao/${id}/emitir`, {}, { tolerar: true });
      qtd++;
    }
  }
  ctx.contagem['notas de débito de antecipações'] = qtd;
  return qtd;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    const qtd = await gerar(ctx);
    console.log(`Notas de débito de antecipações: ${qtd} antecipação(ões) criada(s).`);
    const lista = await u.sql(`SELECT ID, ORCAMENTO_ID, CLIENTE, DATA_RECEBIMENTO, VALOR, PRAZO_EMISSAO, SITUACAO, NOTA_DEBITO_ID FROM ${u.T('principal', 'nota_debito_antecipacao')} ORDER BY ID`).catch(() => []);
    lista.forEach((l) => console.log(`  ${l.ID}  pedido ${l.ORCAMENTO_ID}  cliente ${l.CLIENTE}  ${l.DATA_RECEBIMENTO}  R$ ${l.VALOR}  até ${l.PRAZO_EMISSAO}  ${l.SITUACAO}  nota ${l.NOTA_DEBITO_ID || '-'}`));
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
