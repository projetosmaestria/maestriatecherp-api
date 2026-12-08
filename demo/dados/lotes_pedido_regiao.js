// Vendas > Formar lote por região e sub-regiões (chamado 52409), para os prints da wiki:
//   - "Rota Maringá Zona Norte": região Maringá - Zona Norte com duas sub-regiões marcadas (Zona 7 e Universitário e
//     Jardim Alvorada) e os pedidos da região;
//   - "Rota Cianorte": região Cianorte sem sub-região marcada (todas as da região) e os pedidos dela;
//   - os outros pedidos ficam livres para a tela de formar lote mostrar os grupos (inclusive "Sem região").
// Gravados pela API (POST /lote_pedido/), para o histórico e o filtro gravado serem os reais.
// A coluna lotes_ped.FILTRO_SUBREGIOES (scripts_banco/script_lote_pedido_subregioes.sql) é criada aqui quando o banco
// demo vier de uma base sem ela. Pode rodar sozinho (bancos demo já gerados): node demo/dados/lotes_pedido_regiao.js
const u = require('./util');

async function garantirColuna() {
  const [c] = await u.sql(`SELECT COUNT(*) qtd FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'lotes_ped' AND COLUMN_NAME = 'FILTRO_SUBREGIOES'`, [`${u.PREFIXO}_principal`]);
  if (!Number(c.qtd)) {
    await u.sql(`ALTER TABLE ${u.T('principal', 'lotes_ped')} ADD COLUMN FILTRO_SUBREGIOES VARCHAR(1000) NULL DEFAULT NULL COMMENT 'Sub-regioes usadas para formar o lote no SAX Web (codigos separados por virgula)'`);
  }
}

const PARAMS = { documentos: 'P', situacoes: 'EA,FP' };

async function formar(nomeRegiao, nomesSub, descricao) {
  const [r] = await u.sql(`SELECT CODIGO codigo FROM ${u.T('publico', 'regioes')} WHERE NOME = ?`, [nomeRegiao]);
  if (!r) return null;
  const subs = nomesSub.length
    ? (await u.sql(`SELECT CODIGO codigo FROM ${u.T('publico', 'subregioes')} WHERE REGIAO = ? AND NOME IN (?)`, [r.codigo, nomesSub])).map((s) => Number(s.codigo))
    : [];
  const filtros = { ...PARAMS, regiao: r.codigo, subregioes: subs.join(',') };
  const busca = await u.api('GET', `/lote_pedido/pedidos?${new URLSearchParams(Object.fromEntries(Object.entries(filtros).filter(([, v]) => v !== '')))}`);
  const pedidos = busca.data.map((p) => p.codigo);
  if (!pedidos.length) return null;
  const lote = await u.api('POST', '/lote_pedido/', {
    descricao, veiculo: { tipo: 'Caminhão', marca: 'VW', modelo: 'Delivery', placa: 'DEM1A23' },
    filtros: { documentos: 'P', regiao: r.codigo, subregioes: subs }, pedidos,
  });
  return { codigo: lote.codigo, pedidos: pedidos.length };
}

async function gerar(ctx) {
  if (!(await u.existeTabela('principal', 'lotes_ped')) || !(await u.existeTabela('publico', 'regioes'))) {
    const aviso = 'lotes por região: o banco demo não tem lotes_ped ou regioes';
    if (ctx) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  await garantirColuna();
  await u.prepararApi();
  const feitos = [
    await formar('Maringá - Zona Norte', ['Zona 7 e Universitário', 'Jardim Alvorada'], 'Rota Maringá Zona Norte - terça'),
    await formar('Cianorte', [], 'Rota Cianorte - quinta'),
  ].filter(Boolean);
  if (feitos.length < 2) {
    const aviso = `lotes por região: só ${feitos.length} lote(s) formado(s) (faltam pedidos de clientes nas sub-regiões)`;
    if (ctx) ctx.avisos.push(aviso); else console.warn(aviso);
  }
  if (ctx) ctx.contagem['lotes por região'] = feitos.length;
  return feitos;
}

module.exports = { gerar };

if (require.main === module) {
  gerar(null).then((l) => { console.log('Lotes:', l); return u.fechar(); }).catch((e) => { console.error(e); process.exit(1); });
}
