// Apuração do ICMS e do NCM (11/12/2026): notas FICTÍCIAS da empresa 1 no mês anterior à data base (a competência que
// as telas abrem), com ICMS por item (mvto_tributos), para o livro de apuração mostrar créditos, débitos, isentas,
// outras e o saldo nos prints da wiki e da novidade:
//   - entradas: compras 1.102 (19 %) e 2.102 (12 %), uso e consumo 1.556 sem crédito, devolução de venda 1.202 com
//     crédito e um CT-e de frete 1.353 (transação do tipo H: base e ICMS do cabeçalho);
//   - saídas: vendas 5.102 (19 %) e 6.102 (12 %), 5.405 com ST (CST 60), item isento (CST 40), bonificação 5.910 e uma
//     nota sem impostos por item (ICMS só no cabeçalho), para o aviso do rateio.
// PIS/PASEP e COFINS (12/12/2026, Apuração do PIS/PASEP e da COFINS), no regime não cumulativo (1,65 % e 7,6 %): saídas
// tributadas com CST 01, ST com alíquota zero (06), bonificação em "outras saídas" (49); entradas com crédito (50), uso
// e consumo sem crédito (70); uma compra gravada só com a base combinada (BASE_PIS_COFINS) e a nota sem impostos por item.
// Também cria as descrições de CFOP que faltam no demo (E 353, E 556, S 405, S 910 e S 933, só as que não existem).
// Por SQL (notas fiscais completas não têm endpoint de inclusão). Reexecutável: apaga e recria só o que grava aqui
// (notas marcadas em OBSERVACOES e regras de CFOP marcadas em APLICACAO).
//
// Uso: node demo/dados/apuracao_fiscal.js            (recria)
//      node demo/dados/apuracao_fiscal.js --limpar   (só apaga)
const u = require('./util');

const MARCA = 'Demo apuração fiscal';
const EMPRESA = 1;
const dinheiro = (v) => Math.round(v * 100) / 100;

/** Dia `d` do mês anterior ao da data base (AAAA-MM-DD). */
function diaMesAnterior(d) {
  const hoje = u.dia(0);
  const [ano, mes] = hoje.split('-').map(Number);
  const a = mes === 1 ? ano - 1 : ano;
  const m = mes === 1 ? 12 : mes - 1;
  return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

async function limpar() {
  const T = u.T;
  const notas = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.CODIGO);
  if (notas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_tributos')} WHERE CHAVE_MVTO IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [notas]);
  }
  await u.sql(`DELETE FROM ${T('publico', 'regras_cfop')} WHERE APLICACAO = ?`, [MARCA]);
}

async function descricoesCfop() {
  const T = u.T;
  const faltam = [
    ['E', '353', 'Aquisição de serviço de transporte por estabelecimento comercial'],
    ['E', '556', 'Compra de material para uso ou consumo'],
    ['S', '405', 'Venda de mercadoria sujeita ao regime de substituição tributária'],
    ['S', '910', 'Remessa em bonificação, doação ou brinde'],
    ['S', '933', 'Prestação de serviço tributado pelo ISSQN'],
  ];
  for (const [entSai, cfop, descricao] of faltam) {
    const existe = await u.sql(`SELECT 1 FROM ${T('publico', 'regras_cfop')} WHERE ENT_SAI = ? AND TRIM(CFOP) = ? LIMIT 1`, [entSai, cfop]);
    if (existe.length) continue;
    const [modelo] = await u.sql(`SELECT * FROM ${T('publico', 'regras_cfop')} WHERE ENT_SAI = ? LIMIT 1`, [entSai]);
    if (!modelo) throw new Error('Sem regra de CFOP modelo no demo. Rode o gerador completo antes (demo/recriar.sh).');
    const linha = { ...modelo, CFOP: cfop, DESCRICAO: descricao, APLICACAO: MARCA };
    delete linha.CODIGO;
    await u.sql(`INSERT INTO ${T('publico', 'regras_cfop')} SET ?`, [linha]);
  }
}

const PIS = 1.65;
const COFINS = 7.6;
/** CST do PIS/COFINS e se há a contribuição: pelo sentido e pelo CFOP (ST = alíquota zero, bonificação = outras). */
function pisCofins(entSai, item) {
  if (item.pc) return item.pc;
  if (entSai === 'E') return item.cfop.endsWith('556') ? { cst: '70', tributa: false } : { cst: '50', tributa: true };
  if (item.cfop.endsWith('405')) return { cst: '06', tributa: false };
  if (item.cfop.endsWith('910')) return { cst: '49', tributa: false };
  return { cst: '01', tributa: true };
}

/**
 * Grava uma nota com os itens e os impostos de cada item.
 * itens: [{ produto, quantidade, unitario, cfop, cst, aliquota (ICMS %, 0 = sem ICMS), semTributos }]
 * cab: { transacao, cliFor ('C'|'F'), codigo, data, numero, cfop, entSai, baseCab?, icmsCab?, baseCombinada? }
 */
async function nota(cab, itens) {
  const T = u.T;
  const calculados = itens.map((i, n) => {
    const total = dinheiro(i.quantidade * i.unitario);
    const base = i.aliquota > 0 ? total : 0;
    const pc = pisCofins(cab.entSai, i);
    const basePc = pc.tributa ? total : 0;
    return {
      ...i, item: n + 1, total, base, icms: dinheiro(base * i.aliquota / 100), cstPc: pc.cst, aliqPis: pc.tributa ? PIS : 0,
      aliqCofins: pc.tributa ? COFINS : 0, basePc, pis: dinheiro(basePc * PIS / 100), cofins: dinheiro(basePc * COFINS / 100),
    };
  });
  const total = dinheiro(calculados.reduce((s, i) => s + i.total, 0));
  const base = cab.baseCab != null ? cab.baseCab : dinheiro(calculados.reduce((s, i) => s + i.base, 0));
  const icms = cab.icmsCab != null ? cab.icmsCab : dinheiro(calculados.reduce((s, i) => s + i.icms, 0));
  const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = ?, SERIE = 1, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = ?,
      CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N', CFOP = ?,
      TOTAL_PRODUTOS = ?, TOTAL_NF = ?, BASE_ICMS = ?, VALOR_ICMS = ?, VEND1 = 1, CANCELADA = 'N', OBSERVACOES = ?`,
  [EMPRESA, cab.numero, cab.transacao, cab.cliFor, cab.codigo, cab.data, cab.data, cab.data, cab.cfop,
    total, cab.totalNf != null ? cab.totalNf : total, base, icms, MARCA]);
  if (calculados.length) {
    await u.inserir('principal', 'mvto_produtos', calculados.map((i) => ({
      CHAVE_MVTO: r.insertId, ITEM: i.item, TIPO: 'F', ENT_SAI: cab.entSai, PRODUTO: i.produto, UNIDADE: 'UN', CFOP: i.cfop,
      CST: i.cst, CST_PIS: i.cstPc, CST_COFINS: i.cstPc, ALIQ_PIS: i.aliqPis, ALIQ_COFINS: i.aliqCofins, QUANTIDADE: i.quantidade, VALOR_UNITARIO: i.unitario, TOTAL: i.total, VALOR_DESCONTO: 0, SETOR: 1,
      DATA_MVTO: cab.data, MOV_SALDO: 'N',
    })));
    const comTributos = calculados.filter((i) => !i.semTributos);
    if (comTributos.length) {
      await u.inserir('principal', 'mvto_tributos', comTributos.map((i) => ({
        CHAVE_MVTO: r.insertId, PROD_SERV: 'P', ITEM: i.item, ENT_SAI: cab.entSai, PRODUTO: i.produto,
        BASE_ICMS: i.base, VALOR_ICMS: i.icms, VALOR_PIS: i.pis, VALOR_COFINS: i.cofins,
        // Compra gravada só com a base combinada: a apuração do PIS/COFINS usa BASE_PIS_COFINS
        BASE_PIS: cab.baseCombinada ? 0 : i.basePc, BASE_COFINS: cab.baseCombinada ? 0 : i.basePc, BASE_PIS_COFINS: i.basePc,
      })));
    }
  }
  return r.insertId;
}

async function gerar() {
  await limpar();
  await descricoesCfop();

  let entrada = 78100;
  let saida = 996100;
  const F = (codigo, dia) => ({ cliFor: 'F', codigo, data: diaMesAnterior(dia), entSai: 'E', numero: entrada++ });
  const C = (codigo, dia) => ({ cliFor: 'C', codigo, data: diaMesAnterior(dia), entSai: 'S', numero: saida++ });

  // Entradas
  await nota({ ...F(7, 3), transacao: 2, cfop: '1.102' }, [
    { produto: 1, quantidade: 400, unitario: 31.9, cfop: '1.102', cst: '000', aliquota: 19 },
    { produto: 5, quantidade: 150, unitario: 18.4, cfop: '1.102', cst: '000', aliquota: 19 },
  ]);
  await nota({ ...F(4, 9), transacao: 2, cfop: '1.102' }, [
    { produto: 9, quantidade: 120, unitario: 22.5, cfop: '1.102', cst: '000', aliquota: 19 },
    { produto: 11, quantidade: 300, unitario: 2.35, cfop: '1.102', cst: '000', aliquota: 19 },
  ]);
  await nota({ ...F(29, 12), transacao: 50, cfop: '2.102', baseCombinada: true }, [
    { produto: 2, quantidade: 220, unitario: 24.7, cfop: '2.102', cst: '000', aliquota: 12 },
    { produto: 3, quantidade: 80, unitario: 41.2, cfop: '2.102', cst: '000', aliquota: 12 },
  ]);
  await nota({ ...F(36, 18), transacao: 9, cfop: '1.556' }, [
    { produto: 12, quantidade: 6, unitario: 58.9, cfop: '1.556', cst: '090', aliquota: 0 },
  ]);
  await nota({ ...F(17, 20), transacao: 12, cfop: '1.353', totalNf: 1480, baseCab: 1480, icmsCab: 177.6 }, []);
  await nota({ cliFor: 'C', codigo: 3, data: diaMesAnterior(22), entSai: 'E', numero: entrada++, transacao: 8, cfop: '1.202' }, [
    { produto: 9, quantidade: 4, unitario: 39.9, cfop: '1.202', cst: '000', aliquota: 19 },
  ]);

  // Saídas
  const vendas = [[1, 4], [2, 7], [4, 11], [5, 15], [3, 21], [1, 26]];
  for (const [cliente, dia] of vendas) {
    await nota({ ...C(cliente, dia), transacao: 1, cfop: '5.102' }, [
      { produto: 1, quantidade: 80 + dia * 4, unitario: 44.9, cfop: '5.102', cst: '000', aliquota: 19 },
      { produto: 9, quantidade: 6 + (dia % 5), unitario: 39.9, cfop: '5.102', cst: '000', aliquota: 19 },
      { produto: 6, quantidade: 3, unitario: 129, cfop: '5.102', cst: '040', aliquota: 0 },
    ]);
  }
  await nota({ ...C(2, 13), transacao: 3, cfop: '6.102' }, [
    { produto: 2, quantidade: 90, unitario: 36.5, cfop: '6.102', cst: '000', aliquota: 12 },
    { produto: 3, quantidade: 40, unitario: 59.9, cfop: '6.102', cst: '000', aliquota: 12 },
  ]);
  await nota({ ...C(4, 17), transacao: 1, cfop: '5.405' }, [
    { produto: 11, quantidade: 120, unitario: 4.9, cfop: '5.405', cst: '060', aliquota: 0 },
    { produto: 12, quantidade: 10, unitario: 89.9, cfop: '5.405', cst: '060', aliquota: 0 },
  ]);
  await nota({ ...C(5, 19), transacao: 7, cfop: '5.910' }, [
    { produto: 4, quantidade: 10, unitario: 21.9, cfop: '5.910', cst: '000', aliquota: 19 },
  ]);
  // Nota gravada sem os impostos por item: a base e o ICMS do cabeçalho são rateados nos itens
  await nota({ ...C(1, 24), transacao: 1, cfop: '5.102', baseCab: 2145, icmsCab: 407.55 }, [
    { produto: 1, quantidade: 30, unitario: 44.9, cfop: '5.102', cst: '000', aliquota: 19, semTributos: true },
    { produto: 5, quantidade: 30, unitario: 26.6, cfop: '5.102', cst: '000', aliquota: 19, semTributos: true },
  ]);
  console.log(`apuracao_fiscal: ${entrada - 78100} notas de entrada e ${saida - 996100} de saída em ${diaMesAnterior(1).slice(0, 7)}`);
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (process.argv.includes('--limpar') ? limpar() : gerar())
    .then(() => u.fechar())
    .catch((e) => { console.error(e); u.fechar(); process.exit(1); });
}
