// Vendas > Controle de pedidos (quadro Pedido, Faturado, Em trânsito, Entregue) para os prints da wiki:
//   - três pedidos faturados com nota e rastreamento passam para "Em trânsito": coletados há 2, 4 e 9 dias, com a
//     previsão da transportadora daqui a 3 dias, hoje e há 3 dias (atrasado), sem a data da entrega;
//   - os demais pedidos com rastreamento continuam "Entregue"; os faturados sem nota e sem rastreamento ficam em "Faturado".
// O rastreamento é o da nota (codigo_rastreamento, como o Gerenciador de faturamentos e as ocorrências de entrega gravam).
// Pode rodar sozinho (bancos demo já gerados): node demo/dados/controle_pedidos.js — refaz as mesmas datas.
const u = require('./util');

// [dias desde a coleta, dias até a previsão da transportadora (negativo = atrasada)]
const EM_TRANSITO = [[2, 3], [4, 0], [9, -3]];

function diaSql(deslocamento) {
  const d = new Date();
  d.setDate(d.getDate() + deslocamento);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function gerar(ctx) {
  const T = u.T;
  // Pedidos de venda da empresa 1 com uma nota de saída válida e rastreamento na nota, dos mais recentes aos mais antigos
  // (o padrão da tela mostra os pedidos aprovados nos últimos 30 dias)
  const pedidos = await u.sql(`SELECT c.CODIGO pedido, r.CODIGO rastreio
      FROM ${T('principal', 'cad_orca')} c
      JOIN ${T('principal', 'cad_nf')} n ON n.PEDIDO = c.CODIGO AND n.CLI_FOR = 'C' AND n.CANCELADA <> 'S' AND n.SITUACAO_NFE NOT IN ('C', 'D')
      JOIN ${T('principal', 'codigo_rastreamento')} r ON r.COD_NF = n.CODIGO
     WHERE c.TIPO IN (1, 2, 3) AND c.FILIAL = 1 AND c.SITUACAO IN ('FI', 'FP') AND c.DATA_PEDIDO >= ?
     ORDER BY c.DATA_PEDIDO DESC, c.CODIGO DESC`, [diaSql(-28)]);
  const usados = new Set();
  let feitos = 0;
  for (const p of pedidos) {
    if (feitos >= EM_TRANSITO.length) break;
    if (usados.has(p.pedido)) continue;
    usados.add(p.pedido);
    const [coleta, previsao] = EM_TRANSITO[feitos];
    await u.sql(`UPDATE ${T('principal', 'codigo_rastreamento')}
        SET DATA_COLETA = ?, DATA_PREVISAO_ENTREGA = ?, DATA_ENTREGA = '0000-00-00 00:00:00' WHERE CODIGO = ?`,
    [`${diaSql(-coleta)} 09:30:00`, `${diaSql(previsao)} 18:00:00`, p.rastreio]);
    feitos += 1;
  }
  if (feitos < EM_TRANSITO.length) {
    const aviso = `controle de pedidos: só ${feitos} pedido(s) em trânsito (faltam pedidos faturados com rastreamento)`;
    if (ctx) ctx.avisos.push(aviso); else console.warn(aviso);
  }
  if (ctx) ctx.contagem['controle de pedidos'] = feitos;
  return feitos;
}

module.exports = { gerar };

if (require.main === module) {
  gerar(null).then((n) => { console.log(`Em trânsito: ${n}`); return u.fechar(); }).catch((e) => { console.error(e); process.exit(1); });
}
