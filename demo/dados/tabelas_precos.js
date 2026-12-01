// Compras / Estoque > Custos e Preços > Tabelas de preços: as tabelas fictícias do demo (Varejo padrão e consulta 1,
// Atacado consulta 2 e no site, Regional com a Varejo como base e reajuste de 5%, uma inativa sem uso e uma criada
// pela API) com níveis (LBV padrão), preços, promoções e descontos máximos; a colaboradora Carla (2) com a 024.01
// e liberada só em Atacado e Regional (visibilidade de quem não é supervisor; sem 024.03 nem 477.02); orçamentos e
// pedidos com as tabelas (exclusão bloqueada, 409, e último pedido na prévia). Alterações pela API, para o histórico
// ter registros reais; o que não tem endpoint (preços, vínculos, pedidos) vai por SQL.
// Reexecutável: node demo/dados/tabelas_precos.js
const u = require('./util');

const NIVEIS_PADRAO = [
  { sigla: 'A', descricao: 'Atacado e construtoras' },
  { sigla: 'B', descricao: 'Balcão (varejo)' },
  { sigla: 'C', descricao: 'Curva C (baixo giro)' },
];

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  const tabela = async (descricao) => (await u.sql(`SELECT CODIGO FROM ${T('publico', 'tab_precos')} WHERE DESCRICAO = ?`, [descricao]))[0];

  // Níveis (criados pelo gerador de Níveis de margem; se ainda não existem, os mesmos A, B e C)
  for (const n of NIVEIS_PADRAO) {
    const [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'niveis')} WHERE UPPER(LEFT(TRIM(SIGLA), 1)) = ?`, [n.sigla]);
    if (!existe) await u.inserir('publico', 'niveis', [{ SIGLA: n.sigla, DESCRICAO: n.descricao, DATA_CADASTRO: u.dia(0), ATIVO: 'S' }]);
  }
  const niveis = {};
  for (const l of await u.sql(`SELECT CODIGO, UPPER(LEFT(TRIM(SIGLA), 1)) SIGLA FROM ${T('publico', 'niveis')} WHERE ATIVO = 'S'`)) niveis[l.SIGLA] = l.CODIGO;
  const comNiveis = (lbv) => Object.entries(lbv).filter(([s]) => niveis[s]).map(([s, v]) => ({ nivel: niveis[s], lbv: v }));

  // Linhas de todos os produtos nas tabelas já existentes (o desktop cria ao gravar a tabela)
  await u.sql(`INSERT IGNORE INTO ${T('publico', 'prod_tabprecos')} (TABELA, PRODUTO, LBV, PRECO, PROMOCAO, VALID_PROM)
    SELECT t.CODIGO, p.CODIGO, 0, 0, 0, '0000-00-00' FROM ${T('publico', 'tab_precos')} t CROSS JOIN ${T('publico', 'cad_prod')} p`);
  await u.sql(`INSERT IGNORE INTO ${T('publico', 'descmax_prod')} (TABELA, PRODUTO, UNIDADE, PERC, VALOR)
    SELECT t.CODIGO, p.CODIGO, 1, 0, 0 FROM ${T('publico', 'tab_precos')} t CROSS JOIN ${T('publico', 'cad_prod')} p`);

  // Uma tabela inativa e sem uso (pode ser excluída)
  if (!await tabela('Feirão de 2025 (encerrada)')) {
    await u.inserir('publico', 'tab_precos', [{ DESCRICAO: 'Feirão de 2025 (encerrada)', DATA_CADASTRO: '2025-06-10', PADRAO: 'N', ATIVO: 'N' }]);
  }
  const varejo = await tabela('Varejo');
  const atacado = await tabela('Atacado / construtoras');
  const regional = await tabela('Regional Norte do Paraná');
  if (!varejo || !atacado || !regional) throw new Error('Tabelas Varejo, Atacado e Regional não encontradas (rode base.js e clientes_alteracao.js antes).');

  // Varejo: consulta 1 e níveis; Atacado: consulta 2, site, código externo, desconto máximo em percentual e níveis
  const [v] = await u.sql(`SELECT CONSULTA1, CODIGO_EXTERNO FROM ${T('publico', 'tab_precos')} WHERE CODIGO = ?`, [varejo.CODIGO]);
  if (v.CONSULTA1 !== 'S') await u.api('POST', `/tabela_preco_cadastro/${varejo.CODIGO}/consulta1`, {});
  if (!v.CODIGO_EXTERNO) await u.api('PUT', `/tabela_preco_cadastro/${varejo.CODIGO}`, { codigo_externo: 'VAR', niveis: comNiveis({ A: 18, B: 32, C: 45 }) });
  const [a] = await u.sql(`SELECT CONSULTA2, SITE FROM ${T('publico', 'tab_precos')} WHERE CODIGO = ?`, [atacado.CODIGO]);
  if (a.CONSULTA2 !== 'S') await u.api('POST', `/tabela_preco_cadastro/${atacado.CODIGO}/consulta2`, {});
  if (a.SITE !== 'S') {
    await u.api('PUT', `/tabela_preco_cadastro/${atacado.CODIGO}`, { site: 'S', codigo_externo: 'ATC', ajuste_desc: 'P', niveis: comNiveis({ A: 12, B: 20, C: 28 }) });
    await u.api('PUT', `/tabela_preco_cadastro/${atacado.CODIGO}`, { niveis: comNiveis({ A: 14, B: 22, C: 30 }) });
  }

  // Regional: Varejo como base, com 5% de reajuste (os ajustes vêm da base)
  const [r] = await u.sql(`SELECT TABELA_BASE_ID FROM ${T('publico', 'tab_precos')} WHERE CODIGO = ?`, [regional.CODIGO]);
  if (!Number(r.TABELA_BASE_ID)) {
    await u.api('PUT', `/tabela_preco_cadastro/${regional.CODIGO}`, { tabela_base_id: varejo.CODIGO, tipo_reajuste: 'PERCENTUAL', reajuste: 5, codigo_externo: 'RNP' });
  }

  // Tabela criada pela API (com as linhas zeradas de todos os produtos, como o desktop)
  let revenda = await tabela('Revenda / lojistas');
  if (!revenda) {
    await u.api('POST', '/tabela_preco_cadastro/', { descricao: 'Revenda / lojistas', ativo: 'S', ajuste_custo: 'P', ajuste_desc: 'V', niveis: comNiveis({ A: 15, B: 25 }) });
    revenda = await tabela('Revenda / lojistas');
  }

  // Preços: Atacado 8% abaixo do Varejo, Regional 5% acima, Revenda 12% abaixo; promoções na Varejo e no Atacado
  const preco = (destino, fator) => u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} d JOIN ${T('publico', 'prod_tabprecos')} o ON o.PRODUTO = d.PRODUTO AND o.TABELA = ? AND o.LIG_PROD_REFERENCIA = d.LIG_PROD_REFERENCIA
    SET d.PRECO = ROUND(o.PRECO * ?, 2), d.PRECO_MINIMO = ROUND(o.PRECO * ? * 0.95, 2), d.LBV = o.LBV, d.LBC = o.LBC, d.NIVEL = o.NIVEL
    WHERE d.TABELA = ? AND d.PRECO = 0 AND o.PRECO > 0`, [varejo.CODIGO, fator, fator, destino]);
  await preco(atacado.CODIGO, 0.92);
  await preco(regional.CODIGO, 1.05);
  await preco(revenda.CODIGO, 0.88);
  // Varejo: LBV de cada produto pelo nível (para a grade de preços mostrar o lucro)
  await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} SET LBV = CASE NIVEL WHEN 'A' THEN 18 WHEN 'B' THEN 32 WHEN 'C' THEN 45 ELSE 25 END
    WHERE TABELA = ? AND PRECO > 0 AND LBV = 0`, [varejo.CODIGO]);
  await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} SET LBC = ROUND(LBV / (100 - LBV) * 100, 3) WHERE LBV > 0 AND LBV < 100 AND LBC = 0`);
  // Revenda: alguns produtos ficam sem preço (contagem "sem preço" na prévia)
  await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} SET PRECO = 0, PRECO_MINIMO = 0 WHERE TABELA = ? AND MOD(PRODUTO, 7) = 0`, [revenda.CODIGO]);
  for (const [t, divisor] of [[varejo.CODIGO, 9], [atacado.CODIGO, 13]]) {
    await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} SET PROMOCAO = ROUND(PRECO * 0.9, 2), VALID_PROM = ?
      WHERE TABELA = ? AND PRECO > 0 AND MOD(PRODUTO, ?) = 0 AND PROMOCAO = 0`, [u.dia(20), t, divisor]);
  }
  // Descontos máximos: 5% no Atacado (percentual); R$ 2,00 na Varejo (valor)
  await u.sql(`UPDATE ${T('publico', 'descmax_prod')} SET PERC = 5 WHERE TABELA = ? AND PERC = 0`, [atacado.CODIGO]);
  await u.sql(`UPDATE ${T('publico', 'descmax_prod')} SET VALOR = 2 WHERE TABELA = ? AND VALOR = 0`, [varejo.CODIGO]);

  // Carla (2): 024.01 e liberada em Atacado e Regional; Patrícia (7) em Varejo e Atacado
  await u.sql(`INSERT IGNORE INTO ${T('publico', 'tabprecos_vendedor')} (VENDEDOR, COD_TABELA, PADRAO) VALUES (2, ?, 'S'), (2, ?, 'S'), (7, ?, 'S'), (7, ?, 'S')`,
    [atacado.CODIGO, regional.CODIGO, varejo.CODIGO, atacado.CODIGO]);
  const [temPerm] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 2 AND OPCOES = '024.01'`);
  if (!Number(temPerm.qtd)) await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, '024.01')`);

  // Orçamentos e pedidos: a maioria na Varejo; o mais recente (Juliana) no Atacado e um da Carla na Regional
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET TABELA_PRECO_ID = ? WHERE COALESCE(TABELA_PRECO_ID, 0) = 0`, [varejo.CODIGO]);
  const [recente] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE VENDEDOR = 4 ORDER BY DATA_CADASTRO DESC, CODIGO DESC LIMIT 1`);
  if (recente) await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET TABELA_PRECO_ID = ? WHERE CODIGO = ?`, [atacado.CODIGO, recente.CODIGO]);
  const [daCarla] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE VENDEDOR = 2 ORDER BY DATA_CADASTRO DESC, CODIGO DESC LIMIT 1 OFFSET 1`);
  if (daCarla) await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET TABELA_PRECO_ID = ? WHERE CODIGO = ?`, [regional.CODIGO, daCarla.CODIGO]);
  await u.sql(`UPDATE ${T('principal', 'pro_orca')} i JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = i.ORCAMENTO SET i.Id_TabPreco = o.TABELA_PRECO_ID, i.TABELA = o.TABELA_PRECO_ID`);

  const [qtd] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'tab_precos')}`);
  ctx.contagem['Tabelas de preços'] = qtd.qtd;
  return qtd.qtd;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`Tabelas de preços: ${qtd} tabela(s) com níveis, preços, promoções, vínculos e pedidos.`);
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
