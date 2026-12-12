// Livro fiscal (12/12/2026): notas FICTÍCIAS da empresa 1 no mês anterior à data base (o período com que os registros de
// entrada e de saída abrem), para os prints da wiki e da novidade mostrarem as linhas que não vêm dos itens:
//   - entrada: CT-e de frete (transação 12, tipo H: valores do cabeçalho, ICMS 12 %);
//   - saídas: nota complementar de ICMS (transação 17, tipo L) e uma venda cancelada (aparece só com a situação
//     "Canceladas" marcada, fora dos totais).
// As demais notas do período vêm dos outros geradores (faturamento, serviços, compras). Por SQL (notas fiscais completas
// não têm endpoint de inclusão). Reexecutável: apaga e recria só as notas marcadas em OBSERVACOES.
//
// Uso: node demo/dados/livro_fiscal.js            (recria)
//      node demo/dados/livro_fiscal.js --limpar   (só apaga)
const u = require('./util');

const MARCA = 'Demo livro fiscal';
const EMPRESA = 1;

/** Dia `d` do mês anterior ao da data base (AAAA-MM-DD). */
function diaMesAnterior(d) {
  const [ano, mes] = u.dia(0).split('-').map(Number);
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
}

async function nota(c) {
  const T = u.T;
  const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = ?, SERIE = 1, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = ?,
      CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = ?, CFOP = ?,
      TOTAL_PRODUTOS = ?, TOTAL_NF = ?, BASE_ICMS = ?, VALOR_ICMS = ?, VEND1 = 1, CANCELADA = ?, OBSERVACOES = ?`,
  [EMPRESA, c.numero, c.transacao, c.cliFor, c.codigo, c.data, c.data, c.data, c.situacao || 'N', c.cfop,
    c.produtos || 0, c.total, c.base || 0, c.icms || 0, c.cancelada ? 'S' : 'N', MARCA]);
  if (c.itens) {
    await u.inserir('principal', 'mvto_produtos', c.itens.map((i, n) => ({
      CHAVE_MVTO: r.insertId, ITEM: n + 1, TIPO: 'F', ENT_SAI: 'S', PRODUTO: i.produto, UNIDADE: 'UN', CFOP: c.cfop,
      CST: '000', QUANTIDADE: i.quantidade, VALOR_UNITARIO: i.unitario, TOTAL: i.quantidade * i.unitario, VALOR_DESCONTO: 0,
      SETOR: 1, DATA_MVTO: c.data, MOV_SALDO: 'N',
    })));
    await u.inserir('principal', 'mvto_tributos', c.itens.map((i, n) => ({
      CHAVE_MVTO: r.insertId, PROD_SERV: 'P', ITEM: n + 1, ENT_SAI: 'S', PRODUTO: i.produto,
      BASE_ICMS: i.quantidade * i.unitario, VALOR_ICMS: Math.round(i.quantidade * i.unitario * 19) / 100,
    })));
  }
}

async function gerar() {
  await limpar();
  // CT-e de frete da Transportadora (fornecedor 17), valores só no cabeçalho
  await nota({ numero: 78190, transacao: 12, cliFor: 'F', codigo: 17, data: diaMesAnterior(14), cfop: '1.353', total: 960, base: 960, icms: 115.2 });
  // Complemento de ICMS de uma venda (cliente 2)
  await nota({ numero: 996190, transacao: 17, cliFor: 'C', codigo: 2, data: diaMesAnterior(16), cfop: '5.102', total: 0, base: 0, icms: 38.6 });
  // Venda cancelada (cliente 4): fica fora do livro, salvo com "Canceladas" marcada
  await nota({
    numero: 996191, transacao: 1, cliFor: 'C', codigo: 4, data: diaMesAnterior(18), cfop: '5.102', produtos: 449, total: 449,
    base: 449, icms: 85.31, cancelada: true, situacao: 'C', itens: [{ produto: 1, quantidade: 10, unitario: 44.9 }],
  });
  console.log(`livro_fiscal: CT-e, complemento e uma venda cancelada em ${diaMesAnterior(1).slice(0, 7)}`);
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (process.argv.includes('--limpar') ? limpar() : gerar())
    .then(() => u.fechar())
    .catch((e) => { console.error(e); u.fechar(); process.exit(1); });
}
