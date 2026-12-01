// Vendas > Tributações > Tabela Camex: a lista vem do catálogo (copiar_catalogos.sh, principal:camex); aqui entram
// a versão da tabela (como se o SAX desktop tivesse rodado o script), itens incluídos manualmente pela API (um deles
// alterado, para o histórico) e produtos importados com NCM desses itens (origem 1 e 2), para a coluna "Produtos
// importados", o filtro e a confirmação da exclusão. Reexecutável: o que já existe não é criado de novo.
const u = require('./util');

const ITENS = [
  { ncm: '84671110', ex: 1, aliquota: 2, descricao: 'Esmerilhadeiras angulares portáteis com motor sem escovas e controle eletrônico de rotação', origem: '1' },
  {
    ncm: '84672200', ex: 0, aliquota: 0, descricao: 'Serras circulares portáteis com guia a laser e sistema de extração de pó', origem: '2',
    depois: { descricao: 'Serras circulares portáteis com guia a laser, freio eletrônico e sistema de extração de pó' },
  },
  { ncm: '90049010', ex: 0, aliquota: 8, descricao: 'Óculos de proteção com lentes de policarbonato e tratamento antiembaçante' },
];

async function gerar(ctx) {
  const T = u.T;
  const [lista] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'camex')}`);
  if (!lista.qtd) ctx.avisos.push('Tabela Camex vazia no demo: rode demo/copiar_catalogos.sh para copiar a lista (principal:camex).');

  // Versão da tabela (o SAX desktop grava uma linha por script executado)
  const [versao] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'versao_script_camex')}`);
  if (!versao.qtd) {
    // criado_em é TIMESTAMP: a hora vai no fuso de Brasília, o mesmo da conexão da API com o banco principal
    await u.sql(`INSERT INTO ${T('principal', 'versao_script_camex')} (autor, versao, criado_em, script, versao_sax)
                 VALUES ('Xkey', '2026.09.01', CONVERT_TZ(?, '-03:00', @@session.time_zone), '-- Carga da lista Camex (ambiente de demonstração)', '1.5.2.17')`,
    [`${u.dia(-60)} 08:15:00`]);
  }

  let criados = 0;
  for (const item of ITENS) {
    const [existe] = await u.sql(`SELECT ID FROM ${T('principal', 'camex')} WHERE CODIGO_NCM = ? AND TIPO = 'M'`, [Number(item.ncm)]);
    if (!existe) {
      const corpo = { ncm: item.ncm, ex: item.ex, aliquota: item.aliquota, descricao: item.descricao };
      const codigo = u.idDe(await u.api('POST', '/camex/', corpo));
      if (item.depois) await u.api('PUT', `/camex/${codigo}`, { ...corpo, ...item.depois });
      criados++;
    }
    // Produto do demo com esse NCM passa a ser importado (origem 1 = importação direta, 2 = adquirida no mercado interno)
    if (item.origem) {
      await u.sql(`UPDATE ${T('publico', 'cad_prod')} p JOIN ${T('publico', 'class_fiscal')} cf ON cf.CODIGO = p.CLASS_FISCAL
                      SET p.ORIGEM = ? WHERE REPLACE(cf.NCM, '.', '') = ? AND p.ORIGEM = '0'`, [item.origem, item.ncm]);
    }
  }
  ctx.contagem['Tabela Camex (manuais)'] = criados;
}

module.exports = { gerar };
