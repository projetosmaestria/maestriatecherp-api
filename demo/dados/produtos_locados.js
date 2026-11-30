// Vendas > Relatórios gerenciais > Produtos locados (controllers/vendas/produtos_locados.js):
// - transações de locação com "Controla locação por número de série": 40 Remessa de bens em locação (saída, empresas
//   1 e 2), 41 Retorno de bens locados (entrada, registra a devolução), 42 Retorno de bens locados - sem controle
//   (entrada SEM o controle: a devolução não é registrada) e 43 Venda de equipamento locado (saída de venda);
// - quatro equipamentos controlados por série (betoneira, andaime, compactador e gerador) com séries fictícias;
// - notas e produtos_locados gravados como o SAX desktop grava ao faturar (NF.pas): a API do SAX Web não grava a
//   locação. Casos: locados recentes e há mais de um ano (um com cliente inativo), devolvido com registro, voltou por
//   nota de entrada sem o controle (retorno sem registro, com o aviso da transação 42), locada de novo sem devolução
//   (devolução não registrada), devolução gravada por nota cancelada (continua locado, com alerta), vendido, nota de
//   locação cancelada (some do relatório) e uma locação da empresa 2.
// Reexecutável (as notas só são criadas quando a série NF 76001 ainda não existe):
//   node demo/dados/produtos_locados.js
const u = require('./util');

const TRANSACOES = [
  { filial: 1, codigo: 40, nome: 'Remessa de bens em locação', ent_sai: 'S', tipo: 'O', controla: 'S' },
  { filial: 2, codigo: 40, nome: 'Remessa de bens em locação', ent_sai: 'S', tipo: 'O', controla: 'S' },
  { filial: 1, codigo: 41, nome: 'Retorno de bens locados', ent_sai: 'E', tipo: 'O', controla: 'S' },
  { filial: 1, codigo: 42, nome: 'Retorno de bens locados - sem controle', ent_sai: 'E', tipo: 'O', controla: 'N' },
  { filial: 1, codigo: 43, nome: 'Venda de equipamento locado', ent_sai: 'S', tipo: 'V', controla: 'S' },
];

const PRODUTOS = [
  { chave: 'betoneira', descricao: 'Betoneira 400 L monofásica (locação)', prefixo: 'BT400', custo: 3890 },
  { chave: 'andaime', descricao: 'Andaime tubular 1,5 x 1,0 m (locação)', prefixo: 'AND15', custo: 420 },
  { chave: 'compactador', descricao: 'Compactador de solo a gasolina 80 kg (locação)', prefixo: 'CPS80', custo: 6150 },
  { chave: 'gerador', descricao: 'Gerador a gasolina 5,5 kVA (locação)', prefixo: 'GER55', custo: 4780 },
];

async function criarTransacao(t) {
  const T = u.T;
  const [ja] = await u.sql(`SELECT ID FROM ${T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [t.filial, t.codigo]);
  if (ja) return;
  // Copia a "Remessa para conserto" (15, saída) ou o "Retorno de conserto" (16, entrada) da empresa 1
  const modelo = t.ent_sai === 'S' ? 15 : 16;
  const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'transacoes' AND COLUMN_NAME <> 'ID' ORDER BY ORDINAL_POSITION`, [`${u.PREFIXO}_principal`])).map((l) => l.c);
  const fixos = { FILIAL: t.filial, CODIGO: t.codigo, NOME: t.nome, NATUREZA: t.nome, ENT_SAI: t.ent_sai, TIPO: t.tipo, CONTROLA_LOCACAO_SERIE: t.controla, GERA_FINANCEIRO: t.tipo === 'V' ? 'S' : 'N', ATIVA: 'S' };
  await u.sql(`INSERT INTO ${T('principal', 'transacoes')} (${cols.map((c) => `\`${c}\``).join(', ')})
    SELECT ${cols.map((c) => (fixos[c] !== undefined ? '?' : `\`${c}\``)).join(', ')} FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND CODIGO = ? LIMIT 1`,
  [...cols.filter((c) => fixos[c] !== undefined).map((c) => fixos[c]), modelo]);
}

async function criarProduto(p) {
  const T = u.T;
  const [ja] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO = ?`, [p.descricao]);
  if (ja) return ja.CODIGO;
  // Copia o cadastro do produto 14 (tipo mercadoria) e liga o controle de lote/série
  const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME <> 'CODIGO' ORDER BY ORDINAL_POSITION`, [`${u.PREFIXO}_publico`])).map((l) => l.c);
  const fixos = { DESCRICAO: p.descricao, DESCR_REDUZ: p.descricao.slice(0, 50), CONTR_LOTE_SERIE: 'S', NUM_ORIGINAL: '', NUM_FABRICANTE: p.prefixo, CUSTO_MEDIO: p.custo, ULT_CUSTO: p.custo, ATIVO: 'S', BLOQ_RECALC: 'N' };
  const r = await u.sql(`INSERT INTO ${T('publico', 'cad_prod')} (${cols.map((c) => `\`${c}\``).join(', ')})
    SELECT ${cols.map((c) => (fixos[c] !== undefined ? '?' : `\`${c}\``)).join(', ')} FROM ${T('publico', 'cad_prod')} WHERE CODIGO = 14`,
  cols.filter((c) => fixos[c] !== undefined).map((c) => fixos[c]));
  const codigo = r.insertId;
  await u.inserir('publico', 'unid_prod', [{ PRODUTO: codigo, ITEM: 1, DESCRICAO: 'Unidade', SIGLA: 'UN', FATOR_VAL: 1, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: 'N' }]);
  return codigo;
}

async function criarSerie(produto, serie) {
  const T = u.T;
  const [ja] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'lotes_series')} WHERE PRODUTO = ? AND SERIE = ?`, [produto, serie]);
  if (ja) return ja.CODIGO;
  return u.inserir('publico', 'lotes_series', [{ PRODUTO: produto, LOTE: '', SERIE: serie, FORNECEDOR: 0, ATIVO: 'S' }]);
}

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  for (const t of TRANSACOES) await criarTransacao(t);
  const cod = {};
  for (const p of PRODUTOS) cod[p.chave] = await criarProduto(p);

  const [ja] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE FILIAL = 1 AND NUMERO_NF = 76001`);
  if (ja) { ctx.contagem['Produtos locados'] = 0; return; }

  const series = {};
  const serie = async (chave, n) => {
    const p = PRODUTOS.find((x) => x.chave === chave);
    const texto = `${p.prefixo}-${String(n).padStart(4, '0')}`;
    series[texto] = series[texto] || await criarSerie(cod[chave], texto);
    return { id: series[texto], produto: cod[chave] };
  };
  let numero = 76000;
  // Nota com as séries (mvto_lotes_series) como o faturamento grava; devolve o código da nota
  const nota = async ({ filial = 1, transacao, cliente, dias, itens, cancelada = 'N' }) => {
    numero += 1;
    const data = u.dia(-dias);
    const id = await u.inserir('principal', 'cad_nf', [{
      FILIAL: filial, SERIE: filial === 2 ? 21 : 1, NUMERO_NF: numero, TRANSACAO: transacao, CLI_FOR: 'C', CODIGO_CLI_FOR: cliente,
      DATA_EMISSAO: data, DATA_SAIDA_ENTRADA: data, SITUACAO_NFE: 'A', CANCELADA: cancelada, TOTAL_NF: 0, VEND1: 1,
    }]);
    const entSai = TRANSACOES.find((t) => t.codigo === transacao).ent_sai;
    await u.inserir('principal', 'mvto_lotes_series', itens.map((s, i) => ({
      CHAVE_MVTO: id, ITEM: i + 1, TIPO: 'F', LOTE_SERIE: s.id, QUANTIDADE: 1, SETOR: 1, ENT_SAI: entSai,
    })));
    return { id, data };
  };
  // Saída de locação: grava produtos_locados como o NF.pas
  const locar = async (args) => {
    const n = await nota({ transacao: 40, ...args });
    if (args.cancelada !== 'S' || args.gravarMesmoCancelada) {
      await u.inserir('principal', 'produtos_locados', args.itens.map((s) => ({ CHAVE_MVTO_LOCACAO: n.id, SERIE: s.id, DATA_LOCACAO: n.data })));
    }
    return n;
  };
  // Entrada de retorno: com o controle (41) grava a devolução; sem ele (42) só a nota
  const devolver = async ({ transacao = 41, cliente, dias, itens, cancelada = 'N' }) => {
    const n = await nota({ transacao, cliente, dias, itens, cancelada });
    if (transacao === 41) {
      for (const s of itens) {
        await u.sql(`UPDATE ${T('principal', 'produtos_locados')} SET CHAVE_MVTO_DEVOLUCAO = ?, DATA_DEVOLUCAO = ? WHERE SERIE = ? AND CHAVE_MVTO_DEVOLUCAO = 0`, [n.id, n.data, s.id]);
      }
    }
    return n;
  };

  // Locados recentes: Construtora Ipê Amarelo (2) com betoneiras e andaimes; Edificações Vale Norte (7) com gerador
  await locar({ cliente: 2, dias: 12, itens: [await serie('betoneira', 1), await serie('betoneira', 2), await serie('andaime', 1), await serie('andaime', 2), await serie('andaime', 3), await serie('andaime', 4)] });
  await locar({ cliente: 7, dias: 33, itens: [await serie('gerador', 1), await serie('compactador', 1)] });
  await locar({ cliente: 14, dias: 5, itens: [await serie('andaime', 5), await serie('andaime', 6)] });
  // Locado há mais de um ano: Reformas Bom Lar (4, cliente inativo) e Hidráulica Gota Certa (12)
  await locar({ cliente: 4, dias: 410, itens: [await serie('betoneira', 3), await serie('andaime', 7)] });
  await locar({ cliente: 12, dias: 395, itens: [await serie('gerador', 2)] });
  // Devolvido com registro (transação 41)
  await locar({ cliente: 3, dias: 90, itens: [await serie('compactador', 2), await serie('andaime', 8)] });
  await devolver({ cliente: 3, dias: 61, itens: [await serie('compactador', 2), await serie('andaime', 8)] });
  // Voltou por nota de entrada sem o controle (42): retorno sem registro, com o aviso da transação
  await locar({ cliente: 5, dias: 150, itens: [await serie('betoneira', 4), await serie('andaime', 9)] });
  await devolver({ transacao: 42, cliente: 5, dias: 118, itens: [await serie('betoneira', 4), await serie('andaime', 9)] });
  // Locada de novo sem devolução: a primeira (cliente 6) fica "devolução não registrada"; a atual é do cliente 10
  await locar({ cliente: 6, dias: 240, itens: [await serie('gerador', 3)] });
  await locar({ cliente: 10, dias: 45, itens: [await serie('gerador', 3)] });
  // Devolução gravada por nota que depois foi cancelada: não vale (continua locado, com alerta)
  await locar({ cliente: 8, dias: 70, itens: [await serie('compactador', 3)] });
  await devolver({ cliente: 8, dias: 40, itens: [await serie('compactador', 3)], cancelada: 'S' });
  // Vendido (transação de venda que controla a locação)
  await nota({ transacao: 43, cliente: 13, dias: 20, itens: [await serie('betoneira', 5)] })
    .then((n) => u.inserir('principal', 'produtos_locados', [{ CHAVE_MVTO_LOCACAO: n.id, SERIE: series['BT400-0005'], DATA_LOCACAO: n.data }]));
  // Nota de locação cancelada: some do relatório
  await locar({ cliente: 11, dias: 25, itens: [await serie('andaime', 10)], cancelada: 'S', gravarMesmoCancelada: true });
  // Empresa 2 (Londrina)
  await locar({ filial: 2, cliente: 9, dias: 18, itens: [await serie('compactador', 4), await serie('gerador', 4)] });

  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'produtos_locados')}`);
  ctx.contagem['Produtos locados'] = Number(qtd);
}

module.exports = { gerar };

if (require.main === module) {
  gerar().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
