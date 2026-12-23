// Contábil e Escrita > SPED > Ressarcimento de ST: compras com ICMS ST e vendas para outra UF fictícias da empresa 1 (PR):
//   - cinco produtos com ST: destacado na nota, retido antes com o XML guardado, retido antes sem o XML (a compra fica
//     sem valor) e comprado em quantidade menor que a vendida;
//   - compras há 3 meses e no mês passado; vendas de CFOP 6.102 há 2 meses (só os produtos completos) e no mês passado, com uma de CFOP 6.403 (planilha da conta gráfica);
//   - pela API: espelho fiscal sincronizado; o mês de 2 meses atrás apurado, com o arquivo ADRC-ST gerado, protocolo
//     fictício e fechado; o mês passado com pendências;
//   - inventário encerrado na véspera do mês fechado, para o bloco H (motivo 06) do SPED Fiscal dele.
// Reexecutável: a nota que já existe não é gravada de novo.
const u = require('./util');
const { digitoChave } = require('../../services/contabil/espelho_fiscal_auditoria');

const PRODUTOS = ['Disjuntor tripolar 63 A', 'Tinta acrílica premium 18 L', 'Cabo flexível 10 mm² (rolo)', 'Ducha eletrônica 7500 W', 'Torneira gourmet inox'];
const [DISJUNTOR, TINTA, CABO, DUCHA, TORNEIRA] = [0, 1, 2, 3, 4];
// [meses atrás, dia, número, fornecedor, [[produto, quantidade, valor unitário, tipo]]]; tipo: ST destacado, XML ou SEM_XML
const COMPRAS = [
  [3, 6, 62001, 4, [[DISJUNTOR, 60, 82, 'ST'], [CABO, 40, 310, 'ST']]],
  [3, 9, 62002, 3, [[TINTA, 80, 245, 'XML']]],
  [1, 3, 62003, 4, [[DISJUNTOR, 50, 86.5, 'ST'], [TORNEIRA, 4, 190, 'ST']]],
  [1, 4, 62004, 3, [[TINTA, 30, 251, 'XML']]],
  [1, 5, 62005, 2, [[DUCHA, 25, 142, 'SEM_XML']]],
];
// [meses atrás, dia, número, UF, [[produto, quantidade, preço]], 'ST' na venda com ICMS ST para o destino]
const VENDAS = [
  [2, 12, 63001, 'SP', [[DISJUNTOR, 12, 139], [TINTA, 10, 389]]],
  [2, 19, 63002, 'SC', [[TINTA, 6, 392], [CABO, 5, 498]]],
  [1, 11, 63003, 'SP', [[DISJUNTOR, 18, 142], [DUCHA, 8, 229]]],
  [1, 17, 63004, 'SC', [[TINTA, 14, 395], [TORNEIRA, 9, 318]]],
  [1, 24, 63005, 'MG', [[CABO, 6, 505], [DUCHA, 3, 232]]],
  [1, 26, 63006, 'RJ', [[DISJUNTOR, 10, 142], [CABO, 2, 505]], 'ST'],
];
// NCM e CEST de cada produto: o arquivo ADRC-ST pede os dois
const FISCAL = [['8536.20.00', '1200400'], ['3209.10.10', '2400100'], ['8544.49.00', '1200700'], ['8516.10.00', '2104300'], ['8481.80.19', '1007900']];
// Estoque da véspera do primeiro mês de venda: o que foi comprado antes dele [produto, quantidade, custo]
const ESTOQUE = [[DISJUNTOR, 60, 82], [TINTA, 80, 245], [CABO, 40, 310]];
const MVA = 1.42;
const ALIQ_INTERNA = 19.5;
const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const mesAtras = (n) => { const [a, m] = u.dia(0).split('-').map(Number); const t = a * 12 + m - 1 - n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };

/** Copia uma linha trocando os campos informados; sem a chave automática. */
async function copiar(banco, tabela, onde, valores, automatica) {
  const [linha] = await u.sql(`SELECT * FROM ${u.T(banco, tabela)} WHERE ${onde} LIMIT 1`);
  if (!linha) throw new Error(`Ressarcimento de ST: ${tabela} sem o modelo (${onde}).`);
  const nova = { ...linha, ...valores };
  if (automatica) delete nova[automatica];
  return u.inserir(banco, tabela, [nova]);
}

async function produto(nome) {
  const [p] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'cad_prod')} WHERE DESCRICAO = ?`, [nome]);
  if (p) return Number(p.CODIGO);
  const codigo = await copiar('publico', 'cad_prod', 'CODIGO = 12', { DESCRICAO: nome }, 'CODIGO');
  await copiar('publico', 'unid_prod', 'PRODUTO = 12', { PRODUTO: codigo }, 'CODIGO');
  return codigo;
}

async function classificar(codigo, [ncm, cest]) {
  const [classe] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'class_fiscal')} WHERE NCM = ? ORDER BY CODIGO LIMIT 1`, [ncm]);
  await u.sql(`UPDATE ${u.T('publico', 'cad_prod')} SET CEST = ?${classe ? ', CLASS_FISCAL = ?' : ''} WHERE CODIGO = ?`, classe ? [cest, classe.CODIGO, codigo] : [cest, codigo]);
}

/** Inventário encerrado de um dia, com os produtos do ressarcimento. A etapa dos inventários apaga e esta refaz. */
async function inventario(data, codigos) {
  const [ja] = await u.sql(`SELECT ID FROM ${u.T('principal', 'inventarios')} WHERE FILIAL = 1 AND SITUACAO = 'E' AND DATA_FINAL = ?`, [data]);
  if (ja) return;
  const id = await u.inserir('principal', 'inventarios', [{ FILIAL: 1, CODIGO: 0, DATA_CADASTRO: data, DATA_INICIAL: `${data.slice(0, 7)}-01`, DATA_FINAL: data, TIPO_CUSTO_BASE: 'U', SITUACAO: 'X' }]);
  await u.inserir('principal', 'itens_inventario', ESTOQUE.map(([p, quantidade, custo]) => ({ FILIAL: 1, INVENTARIO: id, PRODUTO: codigos[p], QUANTIDADE: quantidade, CUSTO_MEDIO: custo, CUSTO_DIGIT: custo })));
  await u.sql(`UPDATE ${u.T('principal', 'inventarios')} SET CODIGO = ?, SITUACAO = 'E' WHERE ID = ?`, [id, id]);
}

/** Mês de 2 meses atrás: apura, gera o arquivo ADRC-ST, informa um protocolo fictício e fecha. Já feito: não repete. */
async function fecharComArquivo(ano, mes) {
  const url = '/contabil_ressarcimento_st';
  const tolerar = { tolerar: true };
  const [atual] = await u.sql(`SELECT A.ID id, A.SITUACAO situacao, (SELECT COUNT(*) FROM ${u.T('principal', 'ressarcimento_st_arquivo')} R WHERE R.ID_APURACAO = A.ID AND R.SITUACAO = 'VALIDADO') aceitos
    FROM ${u.T('principal', 'ressarcimento_st_apuracao')} A WHERE A.FILIAL = 1 AND A.ANO = ? AND A.MES = ?`, [ano, mes]);
  if (atual && atual.situacao === 'FECHADA') {
    if (atual.aceitos) return;
    await u.api('POST', `${url}/${atual.id}/reabrir`, {}, tolerar);
  }
  const r = await u.api('POST', url, { filial: 1, ano, mes }, tolerar);
  if (!r || r.pendentes) return;
  const arquivo = await u.api('POST', `${url}/${r.codigo}/arquivos`, {}, tolerar);
  if (!arquivo) return;
  await u.api('PUT', `${url}/${r.codigo}/arquivos/${arquivo.codigo}`, { situacao: 'VALIDADO', recibo: 'DEMO-000123', protocolo: '2026.0001234-5' }, tolerar);
  await u.api('POST', `${url}/${r.codigo}/fechar`, {}, tolerar);
}

/** Impostos do item da compra: ICMS próprio de 12% e o ST até a alíquota interna; retido antes não destaca nada. */
function impostos(total, tipo) {
  if (tipo !== 'ST') return { cst: '060', cfop: '1.403', base: 0, icms: 0, baseSt: 0, st: 0 };
  const icms = r2(total * 0.12);
  const baseSt = r2(total * MVA);
  return { cst: '010', cfop: '2.403', base: total, icms, baseSt, st: r2((baseSt * ALIQ_INTERNA) / 100 - icms) };
}

function xmlDaCompra(chave, itens) {
  const det = itens.map((i, k) => `<det nItem="${k + 1}"><prod><cProd>${i.produto}</cProd><xProd>${i.nome}</xProd><qCom>${i.quantidade}</qCom><vProd>${i.total.toFixed(2)}</vProd></prod><imposto><ICMS><ICMS60><orig>0</orig><CST>60</CST><vBCSTRet>${r2(i.total * MVA).toFixed(2)}</vBCSTRet><pST>${ALIQ_INTERNA.toFixed(2)}</pST></ICMS60></ICMS></imposto></det>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${chave}" versao="4.00">${det}</infNFe></NFe></nfeProc>`;
}

/** Grava a nota e os itens a partir de uma nota modelo. */
async function nota({ modelo, transacao, numero, data, cnpj, cabecalho, itens, filial = 1, uf = '41' }) {
  const [ja] = await u.sql(`SELECT CODIGO FROM ${u.T('principal', 'cad_nf')} WHERE FILIAL = ? AND TRANSACAO = ? AND NUMERO_NF = ?`, [filial, transacao, numero]);
  if (ja) return null;
  const base = `${uf}${data.slice(2, 4)}${data.slice(5, 7)}${cnpj}55001${String(numero).padStart(9, '0')}1${String(numero).padStart(8, '0')}`;
  const chave = base + digitoChave(base);
  const soma = (campo) => r2(itens.reduce((s, i) => s + i[campo], 0));
  const [{ prox }] = await u.sql(`SELECT MAX(CODIGO) + 1 prox FROM ${u.T('principal', 'cad_nf')}`);
  await copiar('principal', 'cad_nf', `CODIGO = ${modelo}`, {
    CODIGO: prox, FILIAL: filial, NUMERO_NF: numero, CHAVE_NFE: chave, TRANSACAO: transacao, CFOP: itens[0].cfop, SITUACAO_NFE: 'A', CANCELADA: 'N', DATA_EMISSAO: data, DATA_SAIDA_ENTRADA: data, DATA_CADASTRO: `${data} 08:00:00`,
    BASE_ICMS: soma('base'), VALOR_ICMS: soma('icms'), BASE_ICMS_SUB: soma('baseSt'), VALOR_ICMS_SUB: soma('st'), TOTAL_PRODUTOS: soma('total'), TOTAL_NF: r2(soma('total') + soma('st')), OBSERVACOES: 'Demo ressarcimento de ST', ...cabecalho,
  });
  for (const [k, i] of itens.entries()) {
    const aliquota = i.base ? r2((i.icms * 100) / i.base) : 0;
    await copiar('principal', 'mvto_produtos', `CHAVE_MVTO = ${modelo} AND ITEM = 1 AND TIPO = 'F'`, {
      CHAVE_MVTO: prox, ITEM: k + 1, PRODUTO: i.produto, QUANTIDADE: i.quantidade, VALOR_UNITARIO: i.preco, TOTAL: i.total, CFOP: i.cfop, CST: i.cst, ALIQ_ICMS: aliquota, INCI_ICMS: 100, ALIQ_SUBST: i.st ? ALIQ_INTERNA : 0, DATA_MVTO: data,
    }, 'CODIGO');
    await copiar('principal', 'mvto_tributos', `CHAVE_MVTO = ${modelo} AND ITEM = 1`, { CHAVE_MVTO: prox, ITEM: k + 1, PRODUTO: i.produto, BASE_ICMS: i.base, VALOR_ICMS: i.icms, BASE_SUBST: i.baseSt, VALOR_SUBST: i.st }, 'CODIGO');
  }
  return { codigo: prox, chave };
}

async function gerar(ctx) {
  if (!(await u.existeTabela('principal', 'ressarcimento_st_apuracao'))) { ctx.avisos.push('Ressarcimento de ST: rode scripts_banco/script_ressarcimento_st.sql no demo.'); return; }
  const [mc] = await u.sql(`SELECT N.CODIGO FROM ${u.T('principal', 'cad_nf')} N WHERE N.CODIGO = 99064`);
  const [mv] = await u.sql(`SELECT N.CODIGO FROM ${u.T('principal', 'cad_nf')} N JOIN ${u.T('principal', 'mvto_produtos')} M ON M.CHAVE_MVTO = N.CODIGO AND M.ITEM = 1 AND M.TIPO = 'F'
    WHERE N.FILIAL = 1 AND N.TRANSACAO = 3 AND N.SITUACAO_NFE = 'A' ORDER BY N.CODIGO LIMIT 1`);
  if (!mc || !mv) { ctx.avisos.push('Ressarcimento de ST: faltam a compra 99064 e a venda para fora do estado (apuração fiscal), modelos das notas.'); return; }
  const [empresa] = await u.sql(`SELECT CNPJ FROM ${u.T('principal', 'empresas')} WHERE FILIAL = 1`);
  const cnpj = String(empresa.CNPJ).replace(/\D/g, '').padStart(14, '0').slice(-14);
  const codigos = [];
  for (const nome of PRODUTOS) codigos.push(await produto(nome));
  for (const [i, codigo] of codigos.entries()) await classificar(codigo, FISCAL[i]);
  const meses = new Set();
  for (const [atras, dia, numero, fornecedor, lista] of COMPRAS) {
    const mes = mesAtras(atras);
    const itens = lista.map(([p, quantidade, preco, tipo]) => { const total = r2(quantidade * preco); return { produto: codigos[p], nome: PRODUTOS[p], quantidade, preco, total, tipo, ...impostos(total, tipo) }; });
    const n = await nota({ modelo: mc.CODIGO, transacao: 2, numero, data: `${mes}-${String(dia).padStart(2, '0')}`, cnpj, cabecalho: { CODIGO_CLI_FOR: fornecedor }, itens });
    if (n && itens[0].tipo === 'XML') await u.inserir('principal', 'xml_fatur', [{ FATUR: n.codigo, XML_NFE: xmlDaCompra(n.chave, itens) }]);
    meses.add(mes);
  }
  for (const [atras, dia, numero, uf, lista, st] of VENDAS) {
    const mes = mesAtras(atras);
    const itens = lista.map(([p, quantidade, preco]) => { const total = r2(quantidade * preco); const venda = st ? { ...impostos(total, 'ST'), cfop: '6.403' } : { cst: '000', cfop: '6.102', base: total, icms: r2(total * 0.12), baseSt: 0, st: 0 }; return { produto: codigos[p], quantidade, preco, total, ...venda }; });
    await nota({ modelo: mv.CODIGO, transacao: 3, numero, data: `${mes}-${String(dia).padStart(2, '0')}`, cnpj, cabecalho: { ESTADO_CLI_FOR: uf }, itens });
    meses.add(mes);
  }
  for (const mes of [...meses].sort()) await u.api('POST', '/contabil_espelho_fiscal/sincronizar', { filiais: [1], mes }, { tolerar: true });
  const [anoFechado, mesFechado] = mesAtras(2).split('-').map(Number);
  await inventario(new Date(Date.UTC(anoFechado, mesFechado - 1, 0)).toISOString().slice(0, 10), codigos);
  if (await u.existeTabela('principal', 'ressarcimento_st_arquivo')) await fecharComArquivo(anoFechado, mesFechado);
  else ctx.avisos.push('Ressarcimento de ST: rode scripts_banco/script_adrc_st.sql no demo.');
  const [ano, mes] = mesAtras(1).split('-').map(Number);
  await u.api('POST', '/contabil_ressarcimento_st', { filial: 1, ano, mes }, { tolerar: true });
  const total = await u.api('GET', '/contabil_ressarcimento_st?somente_total=1', undefined, { tolerar: true });
  ctx.contagem['Meses do ressarcimento de ST'] = (total && total.total) || 0;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(ctx.contagem);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, nota, copiar, digitoChave };
