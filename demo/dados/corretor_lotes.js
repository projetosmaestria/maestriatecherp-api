// Compras / Estoque > Corretor de lotes/séries (tela nova; API /corretor_lotes, gravação pela rotina única de estoque).
// Depende dos produtos com lote de demo/dados/lotes_series.js. Cria, como o SAX desktop deixa a base (gravado direto):
// - tinta: o lote TA-2505 com saldo 5 na Loja (pelos movimentos são 3), o lote TA-2409 com saldo 1 no Mostruário (não
//   tem movimento lá) e o lote TA-DESK, cadastrado sem nenhum movimento, com saldo 2 na Loja (fica como está);
// - dois acertos do desktop sem lote: entrada de 4 sacos de argamassa na Loja e saída de 1 furadeira na Loja
//   (o saldo do produto muda, o dos lotes não);
// - pela API (histórico real): a correção do TA-2409 no Mostruário e o lote ligado à saída da furadeira; o resto fica
//   pendente para a tela;
// - a colaboradora Carla (2) só com a permissão de consultar (379.01), para os prints do "Acesso negado".
// Reexecutável: nada é recriado quando o lote TA-DESK já existe.
//   node demo/dados/corretor_lotes.js
const u = require('./util');

const DESCRICOES = {
  tinta: 'Tinta acrílica fosca branco neve 18 L (lote)',
  argamassa: 'Argamassa AC-III cinza 20 kg (lote)',
  furadeira: 'Furadeira de impacto 650 W 127 V (série)',
};

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, '379.01')`);
  const produtos = {};
  for (const [chave, descricao] of Object.entries(DESCRICOES)) {
    const [p] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO = ?`, [descricao]);
    if (!p) { ctx.avisos.push(`Corretor de lotes/séries: produto "${descricao}" não existe (rode antes demo/dados/lotes_series.js).`); return; }
    produtos[chave] = p.CODIGO;
  }
  const lote = async (produto, nome) => {
    const [l] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'lotes_series')} WHERE PRODUTO = ? AND (LOTE = ? OR SERIE = ?)`, [produto, nome, nome]);
    return l ? l.CODIGO : 0;
  };
  if (await lote(produtos.tinta, 'TA-DESK')) return contar(ctx, produtos);

  // 1. Saldos de lote errados (como o desktop deixava)
  const ta2505 = await lote(produtos.tinta, 'TA-2505');
  const ta2409 = await lote(produtos.tinta, 'TA-2409');
  await u.sql(`UPDATE ${T('principal', 'lote_serie_setor')} SET ESTOQUE = 5 WHERE SETOR = 1 AND LOTE_SERIE = ?`, [ta2505]);
  await u.sql(`INSERT INTO ${T('principal', 'lote_serie_setor')} (SETOR, PRODUTO, LOTE_SERIE, ESTOQUE, ID_UNID_PROD)
    SELECT 3, PRODUTO, LOTE_SERIE, 1, ID_UNID_PROD FROM ${T('principal', 'lote_serie_setor')} WHERE SETOR = 1 AND LOTE_SERIE = ?
    ON DUPLICATE KEY UPDATE ESTOQUE = 1`, [ta2409]);
  const novo = await u.sql(`INSERT INTO ${T('publico', 'lotes_series')} (PRODUTO, LOTE, SERIE, FORNECEDOR, DATA_FABRIC, DATA_VALID, ATIVO)
    VALUES (?, 'TA-DESK', '', 0, '0000-00-00', CURDATE() + INTERVAL 300 DAY, 'S')`, [produtos.tinta]);
  await u.sql(`INSERT INTO ${T('principal', 'lote_serie_setor')} (SETOR, PRODUTO, LOTE_SERIE, ESTOQUE, ID_UNID_PROD)
    SELECT 1, ?, ?, 2, ID_UNID_PROD FROM ${T('principal', 'prod_setor')} WHERE PRODUTO = ? AND SETOR = 1 LIMIT 1`, [produtos.tinta, novo.insertId, produtos.tinta]);

  // 2. Acertos do desktop sem lote (copiam um movimento de acerto existente e mudam o necessário)
  const colunas = (await u.sql(`SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'mvto_produtos' AND COLUMN_NAME <> 'CODIGO' ORDER BY ORDINAL_POSITION`,
    [T('principal', 'mvto_produtos').split('.')[0].replace(/`/g, '')])).map((c) => c.COLUMN_NAME);
  const [modelo] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'A' ORDER BY CODIGO DESC LIMIT 1`);
  const [ultimo] = await u.sql(`SELECT GREATEST(IFNULL((SELECT MAX(ITEM) FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'A' AND CHAVE_MVTO = 0), 0), IFNULL((SELECT MAX(ITEM) FROM ${T('principal', 'ace_hist')} WHERE TIPO = 'A'), 0)) item`);
  let item = Number(ultimo.item) || 0;
  const acertoDesktop = async ({ produto, entSai, quantidade, historico, dias }) => {
    item += 1;
    const [unid] = await u.sql(`SELECT u.SIGLA, u.ITEM FROM ${T('principal', 'prod_setor')} ps JOIN ${T('publico', 'unid_prod')} u ON u.CODIGO = ps.ID_UNID_PROD WHERE ps.PRODUTO = ? AND ps.SETOR = 1 LIMIT 1`, [produto]);
    const troca = {
      CHAVE_MVTO: '0', ITEM: String(item), TIPO: "'A'", ENT_SAI: `'${entSai}'`, PRODUTO: String(produto), SETOR: '1', QUANTIDADE: String(quantidade),
      FATOR_QTDE: '1', FATOR_VAL: '1', UNIDADE: `'${(unid && unid.SIGLA) || 'UN'}'`, ITEM_UNID: String((unid && unid.ITEM) || 1),
      DATA_MVTO: `CURDATE() - INTERVAL ${dias} DAY`, HORA_MVTO: "'10:15:00'", CANCELADA: "'N'",
    };
    await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} (${colunas.map((c) => '`' + c + '`').join(', ')})
      SELECT ${colunas.map((c) => (troca[c] !== undefined ? troca[c] : '`' + c + '`')).join(', ')} FROM ${T('principal', 'mvto_produtos')} WHERE CODIGO = ?`, [modelo.CODIGO]);
    await u.sql(`INSERT INTO ${T('principal', 'ace_hist')} (ITEM, TIPO, HISTORICO, USUARIO, SETOR) VALUES (?, 'A', ?, 1, 1)`, [item, historico]);
    await u.sql(`UPDATE ${T('principal', 'prod_setor')} SET ESTOQUE = ESTOQUE ${entSai === 'E' ? '+' : '-'} ? WHERE PRODUTO = ? AND SETOR = 1`, [quantidade, produto]);
    const [m] = await u.sql(`SELECT MAX(CODIGO) codigo FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'A' AND CHAVE_MVTO = 0 AND ITEM = ?`, [item]);
    return m.codigo;
  };
  await acertoDesktop({ produto: produtos.argamassa, entSai: 'E', quantidade: 4, historico: 'Demonstração: sobra de 4 sacos na contagem (lançada no SAX desktop sem lote)', dias: 6 });
  const saidaFuradeira = await acertoDesktop({ produto: produtos.furadeira, entSai: 'S', quantidade: 1, historico: 'Demonstração: furadeira usada no mostruário (lançada no SAX desktop sem série)', dias: 3 });

  // 3. Pela API: corrige o lote do Mostruário e liga a série à saída da furadeira
  await u.api('POST', '/corretor_lotes/saldos', { produto: produtos.tinta, setor: 3, linhas: [{ setor: 3, lote_serie: ta2409 }], observacao: 'Demonstração: lote que não passou pelo mostruário' }, { tolerar: true });
  const serie = await lote(produtos.furadeira, 'FX650-0003');
  await u.api('POST', `/corretor_lotes/movimentos/${saidaFuradeira}`, { lotes: [{ lote_serie: serie, quantidade: 1 }], observacao: 'Demonstração: série conferida na etiqueta' }, { tolerar: true });
  await contar(ctx, produtos);
}

async function contar(ctx, produtos) {
  const [r] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('publico', 'lotes_series')} WHERE PRODUTO = ? AND LOTE = 'TA-DESK'`, [produtos.tinta]);
  if (ctx.contagem) ctx.contagem['casos do corretor de lotes/séries'] = Number(r.qtd) ? 4 : 0;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Corretor de lotes/séries: ${ctx.contagem['casos do corretor de lotes/séries'] || 0} caso(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
