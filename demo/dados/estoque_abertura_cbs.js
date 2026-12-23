// Contábil e Escrita > SPED > Estoque de abertura da CBS (dados fictícios). Só há crédito para quase tudo no lucro presumido,
// então aqui há mais uma pessoa jurídica: "Autopeças Exemplo", empresas 33 (matriz) e 34 (filial).
//   - inventários encerrados de 31/12/2026 nas duas empresas;
//   - um produto de cada caso: monofásico com XML, comum com XML, comprado do Simples sem XML, nota sem prova, de pessoa física,
//     importado, monofásico fora das leis, acabado com estrutura, sem compra e material de consumo;
//   - uma devolução ao fornecedor em janeiro de 2027, para "Somar devoluções";
//   - calculado pela API, com um item conferido (para o histórico).
// Reexecutável: o que já existe não é refeito. Depois de sped_contribuicoes (usa as notas modelo e os fornecedores dele).
const u = require('./util');
const { nota, copiar } = require('./ressarcimento_st');
const { pessoas, gravarImposto, digitos, comMascara } = require('./sped_contribuicoes');

const URL = '/contabil_sped_estoque_abertura';
const [MATRIZ, FILIAL] = [33, 34];
const DATA = '2026-12-31';
const DEVOLUCAO = 90; // transação de devolução de compra das empresas 33 e 34
const P = (t) => u.T('principal', t);
const C = (t) => u.T('publico', t);
const CNPJS = { [MATRIZ]: '22444666000100', [FILIAL]: '22444666000200' };
const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;

// nome: [tipo do produto, NCM]
const PRODUTOS = {
  'Pneu 175/70 R13': [8, '4011.10.00'],
  'Pastilha de freio dianteira': [8, '8708.30.90'],
  'Bateria automotiva 60 Ah': [8, '8507.10.10'],
  'Óleo lubrificante 5W30 1 L': [8, '2710.19.32'],
  'Parafuso de roda M12 (caixa)': [8, '7318.15.00'],
  'Graxa de uso geral 500 g': [8, '3403.19.00'],
  'Caixa de papelão 40 x 30': [8, '4819.10.00'],
  'Bomba hidráulica importada': [8, '8413.60.19'],
  'Suporte de estepe reforçado': [7, '7326.90.90'],
  'Chapa de aço 2 mm': [1, '7208.90.00'],
  'Tinta automotiva preta 900 ml': [1, '3208.90.10'],
  'Macaco sanfona 1 t': [8, '8425.42.00'],
  'Detergente para oficina 5 L': [0, '3402.90.39'],
};
const NORMAL = ['01', 1.65, 7.6];
const REVENDA_MONOFASICA = ['04', 0, 0];
const IMPORTACAO = ['50', 2.1, 9.65];
const SEM_INFORMACAO = ['98', 0, 0];
// [número, data, fornecedor, CFOP, com XML, [[produto, quantidade, custo, imposto]]]
const COMPRAS = [
  [71001, '2026-10-06', 'fornecedor', '1.102', true, [['Pneu 175/70 R13', 120, 268, REVENDA_MONOFASICA], ['Pastilha de freio dianteira', 90, 74.5, REVENDA_MONOFASICA], ['Bateria automotiva 60 Ah', 30, 312, REVENDA_MONOFASICA]]],
  [71002, '2026-10-22', 'fornecedor', '1.102', true, [['Parafuso de roda M12 (caixa)', 200, 38.9, NORMAL], ['Óleo lubrificante 5W30 1 L', 240, 24.6, REVENDA_MONOFASICA]]],
  [71003, '2026-11-05', 'fornecedor', '1.101', true, [['Chapa de aço 2 mm', 60, 185, NORMAL], ['Tinta automotiva preta 900 ml', 80, 42, NORMAL]]],
  [71004, '2026-11-12', 'simples', '1.102', false, [['Graxa de uso geral 500 g', 100, 18.4, SEM_INFORMACAO]]],
  [71005, '2026-11-19', 'energia', '1.101', false, [['Chapa de aço 2 mm', 25, 192, SEM_INFORMACAO]]],
  [71006, '2026-11-24', 'pessoaFisica', '1.102', false, [['Caixa de papelão 40 x 30', 400, 2.15, SEM_INFORMACAO]]],
  [71007, '2026-12-03', 'fornecedor', '3.102', false, [['Bomba hidráulica importada', 20, 940, IMPORTACAO]]],
];
// [empresa, [[produto, quantidade, custo]]]
const INVENTARIOS = [
  [MATRIZ, [['Pneu 175/70 R13', 84, 268], ['Pastilha de freio dianteira', 52, 74.5], ['Bateria automotiva 60 Ah', 18, 312], ['Óleo lubrificante 5W30 1 L', 150, 24.6], ['Parafuso de roda M12 (caixa)', 130, 38.9], ['Graxa de uso geral 500 g', 60, 18.4],
    ['Caixa de papelão 40 x 30', 220, 2.15], ['Bomba hidráulica importada', 12, 940], ['Suporte de estepe reforçado', 24, 310], ['Chapa de aço 2 mm', 40, 187], ['Tinta automotiva preta 900 ml', 35, 42], ['Macaco sanfona 1 t', 9, 128], ['Detergente para oficina 5 L', 14, 31.5]]],
  [FILIAL, [['Pneu 175/70 R13', 16, 268], ['Pastilha de freio dianteira', 20, 74.5], ['Parafuso de roda M12 (caixa)', 25, 38.9]]],
];
// Um suporte leva uma chapa e um quarto da lata de tinta
const ESTRUTURA = [['Suporte de estepe reforçado', 'Chapa de aço 2 mm', 1], ['Suporte de estepe reforçado', 'Tinta automotiva preta 900 ml', 0.25]];

async function empresas(compra) {
  const [ja] = await u.sql(`SELECT FILIAL FROM ${P('empresas')} WHERE FILIAL = ?`, [MATRIZ]);
  if (ja) return;
  const comum = { LUCRO: 'P', REGIME_TRIBUT: 'N', CNAE: '4530-7/03', CMC: '', SUFRAMA: '', ESTADO: 'PR', RAZAO_SOCIAL: 'Autopeças Exemplo Ltda' };
  const dados = { [MATRIZ]: ['Autopeças Exemplo', 'Autopeças Ex.', '9010000033', 'Avenida dos Motores', '1200'], [FILIAL]: ['Autopeças Exemplo Cascavel', 'Autop. Ex. Casc.', '9010000034', 'Rua das Rodas', '85'] };
  for (const f of [MATRIZ, FILIAL]) {
    const [nome, reduzido, inscricao, endereco, numero] = dados[f];
    await copiar('principal', 'empresas', 'FILIAL = 1', { FILIAL: f, ...comum, NOME_FANTASIA: nome, NOME_REDUZ: reduzido, CNPJ: comMascara(digitos(CNPJS[f])), INSCRICAO: inscricao, ENDERECO: endereco, NUMERO: numero, EMAIL: 'fiscal@example.com' });
    await copiar('principal', 'transacoes', 'FILIAL = 1 AND CODIGO = 2', { FILIAL: f }, 'ID');
    await copiar('principal', 'transacoes', 'FILIAL = 1 AND CODIGO = 3', { FILIAL: f, CODIGO: DEVOLUCAO, NOME: 'Devolução de compra', TIPO: 'D', ENT_SAI: 'S' }, 'ID');
    await copiar('principal', 'series', "FILIAL = 1 AND SERIE = '1' AND MODELO = '55' AND ORIGEM = 'P'", { FILIAL: f }, 'CODIGO');
    await copiar('principal', 'series', `FILIAL = 1 AND CODIGO = ${compra.SERIE}`, { FILIAL: f, MODELO: '55', MOD_SINTEGRA: '55', ORIGEM: 'T', GERAR: 'S', SERIE: '1' }, 'CODIGO');
  }
  await u.inserir('principal', 'usuario_filial', [MATRIZ, FILIAL].map((f) => ({ LIG_ID_USUARIO: 1, LIG_ID_FILIAL: f, PRIORIDADE: f })));
}

async function produtos() {
  const codigos = {};
  for (const [nome, [tipo, ncm]] of Object.entries(PRODUTOS)) {
    const ler = async () => (await u.sql(`SELECT CODIGO c FROM ${C('cad_prod')} WHERE DESCRICAO = ?`, [nome]))[0];
    const [classe] = await u.sql(`SELECT CODIGO c FROM ${C('class_fiscal')} WHERE NCM = ? ORDER BY CODIGO LIMIT 1`, [ncm]);
    const fiscal = { TIPO: tipo, CLASS_FISCAL: classe ? classe.c : 0 };
    if (!(await ler())) await copiar('publico', 'cad_prod', 'CODIGO = 12', { DESCRICAO: nome, ...fiscal }, 'CODIGO');
    else await u.sql(`UPDATE ${C('cad_prod')} SET ? WHERE DESCRICAO = ?`, [fiscal, nome]);
    codigos[nome] = Number((await ler()).c);
  }
  for (const [k, [pai, filho, quantidade]] of ESTRUTURA.entries()) {
    const [ja] = await u.sql(`SELECT CODIGO FROM ${C('com_prod')} WHERE PRODUTO = ? AND SUBPRODUTO = ?`, [codigos[pai], codigos[filho]]);
    if (!ja) await u.inserir('publico', 'com_prod', [{ PRODUTO: codigos[pai], SEQ: k + 1, SUBPRODUTO: codigos[filho], QUANTIDADE: quantidade, ORIGEM: 'ESTRUTURA' }]);
  }
  return codigos;
}

async function fornecedor(nome, x) {
  const ler = async () => (await u.sql(`SELECT CODIGO FROM ${C('cad_forn')} WHERE RAZAO_SOCIAL = ?`, [nome]))[0];
  if (!(await ler())) await copiar('publico', 'cad_forn', "RAZAO_SOCIAL = 'Aços Exemplo do Paraná Ltda'", { RAZAO_SOCIAL: nome, NOME_FANTASIA: nome.replace(/ Ltda$/, ''), ...x }, 'CODIGO');
  return { codigo: (await ler()).CODIGO, cnpj: x.CNPJ.replace(/\D/g, '').padStart(14, '0'), uf: 'PR', cidade: 'Maringá' };
}

/** XML só com o que o cálculo lê: regime do emitente, valor, PIS e COFINS de cada item. */
function xmlDaCompra(chave, itens) {
  const grupo = (sigla, [cst, pis, cofins], total) => {
    const aliquota = sigla === 'PIS' ? pis : cofins;
    return aliquota
      ? `<${sigla}><${sigla}Aliq><CST>${cst}</CST><vBC>${total.toFixed(2)}</vBC><p${sigla}>${aliquota.toFixed(4)}</p${sigla}><v${sigla}>${r2((total * aliquota) / 100).toFixed(2)}</v${sigla}></${sigla}Aliq></${sigla}>`
      : `<${sigla}><${sigla}NT><CST>${cst}</CST></${sigla}NT></${sigla}>`;
  };
  const det = itens.map((i, k) => `<det nItem="${k + 1}"><prod><cProd>${i.produto}</cProd><xProd>${i.nome}</xProd><qCom>${i.quantidade}</qCom><vProd>${i.total.toFixed(2)}</vProd></prod><imposto>${grupo('PIS', i.imposto, i.total)}${grupo('COFINS', i.imposto, i.total)}</imposto></det>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${chave}" versao="4.00"><emit><CRT>3</CRT></emit>${det}</infNFe></NFe></nfeProc>`;
}

const montarItens = (codigos, lista, cfop, cst = '000') => lista.map(([nome, quantidade, preco, imposto]) => {
  const total = r2(quantidade * preco);
  return { produto: codigos[nome], nome, quantidade, preco, total, cst, cfop, base: total, icms: r2(total * 0.12), baseSt: 0, st: 0, imposto };
});

async function notas(codigos, modelos, quem) {
  const series = {};
  for (const s of await u.sql(`SELECT CODIGO, ORIGEM FROM ${P('series')} WHERE FILIAL = ? AND MODELO = '55'`, [MATRIZ])) series[s.ORIGEM] = s.CODIGO;
  const cabecalho = (origem, p, extra = {}) => ({ SERIE: series[origem], CLI_FOR: 'F', CODIGO_CLI_FOR: p.codigo, ESTADO_CLI_FOR: p.uf, CIDADE_CLI_FOR: p.cidade, OBSERVACOES: 'Demo estoque de abertura da CBS', ...extra });
  let feitas = 0;
  for (const [numero, data, pessoa, cfop, comXml, lista] of COMPRAS) {
    const itens = montarItens(codigos, lista, cfop);
    const p = quem[pessoa];
    const n = await nota({ modelo: modelos.compra, transacao: 2, numero, data, cnpj: p.cnpj, filial: MATRIZ, itens, cabecalho: cabecalho('T', p) });
    if (!n) continue;
    await gravarImposto(n.codigo, itens);
    if (comXml) await u.inserir('principal', 'xml_fatur', [{ FATUR: n.codigo, XML_NFE: xmlDaCompra(n.chave, itens) }]);
    feitas++;
  }
  const [origem] = await u.sql(`SELECT CODIGO c FROM ${P('cad_nf')} WHERE FILIAL = ? AND TRANSACAO = 2 AND NUMERO_NF = 71001`, [MATRIZ]);
  const devolvidos = montarItens(codigos, [['Pneu 175/70 R13', 6, 268, REVENDA_MONOFASICA]], '5.202');
  if (await nota({ modelo: modelos.venda, transacao: DEVOLUCAO, numero: 72001, data: '2027-01-14', cnpj: digitos(CNPJS[MATRIZ]), filial: MATRIZ, itens: devolvidos, cabecalho: cabecalho('P', quem.fornecedor, { NF_DEVOLVIDA: origem.c }) })) feitas++;
  return feitas;
}

async function inventarios(codigos) {
  for (const [filial, itens] of INVENTARIOS) {
    const [ja] = await u.sql(`SELECT CODIGO FROM ${P('inventarios')} WHERE FILIAL = ? AND DATA_FINAL = ?`, [filial, DATA]);
    if (ja) continue;
    await u.inserir('principal', 'inventarios', [{ FILIAL: filial, CODIGO: 1, DATA_CADASTRO: DATA, DATA_INICIAL: '2026-01-01', DATA_FINAL: DATA, TIPO_CUSTO_BASE: 'U', SITUACAO: 'E' }]);
    await u.inserir('principal', 'itens_inventario', itens.map(([nome, quantidade, custo]) => ({ FILIAL: filial, INVENTARIO: 1, PRODUTO: codigos[nome], QUANTIDADE: quantidade, CUSTO_MEDIO: custo, CUSTO_DIGIT: custo })));
  }
}

async function gerar(ctx) {
  if (!(await u.existeTabela('principal', 'sped_contrib_estoque_item'))) return void ctx.avisos.push('Estoque de abertura da CBS: rode scripts_banco/script_sped_contrib_estoque.sql no demo.');
  const [compra] = await u.sql(`SELECT CODIGO, SERIE FROM ${P('cad_nf')} WHERE CODIGO = 99064`);
  const [venda] = await u.sql(`SELECT N.CODIGO FROM ${P('cad_nf')} N JOIN ${P('mvto_produtos')} M ON M.CHAVE_MVTO = N.CODIGO AND M.ITEM = 1 AND M.TIPO = 'F' WHERE N.FILIAL = 1 AND N.TRANSACAO = 3 AND N.SITUACAO_NFE = 'A' ORDER BY N.CODIGO LIMIT 1`);
  if (!compra || !venda) return void ctx.avisos.push('Estoque de abertura da CBS: faltam a compra 99064 e a venda modelo das notas.');
  await empresas(compra);
  const codigos = await produtos();
  const quem = await pessoas();
  quem.simples = await fornecedor('Química Exemplo Ltda', { CNPJ: comMascara(digitos('77888999000100')), REGIME_TRIBUT: 'S' });
  quem.pessoaFisica = await fornecedor('Fornecedor Exemplo Pessoa Física', { CNPJ: '000.000.001-91', FIS_JUR: 'F' });
  ctx.contagem['Notas do estoque de abertura da CBS'] = await notas(codigos, { compra: compra.CODIGO, venda: venda.CODIGO }, quem);
  await inventarios(codigos);
  const { estoque } = (await u.api('GET', `${URL}/opcoes?filial=${MATRIZ}`)) || {};
  if (estoque) return;
  await u.api('POST', `${URL}/calcular`, { filial: MATRIZ, regime: 'CUMULATIVO' });
  const { data } = (await u.api('GET', `${URL}?filial=${MATRIZ}&texto=${encodeURIComponent('Bomba hidráulica')}`)) || { data: [] };
  if (data[0]) await u.api('PUT', `${URL}/conferir`, { filial: MATRIZ, codigos: [data[0].codigo], mudanca: { observacao: 'Valores conferidos na declaração de importação' } });
}

module.exports = { gerar };

if (require.main === module) {
  (async () => { await u.prepararApi(); const ctx = { contagem: {}, avisos: [] }; await gerar(ctx); console.log(ctx); await u.fechar(); })().catch((e) => { console.error(e); process.exit(1); });
}
