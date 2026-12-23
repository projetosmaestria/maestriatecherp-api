// PPCP: Gerador de OPs e Importador de estruturas, para os prints da wiki e os testes. Tudo fictício:
//   - OPD-201 (empresa 1): portão basculante, com o quadro soldado como componente fabricado, e portão social
//   - OPD-202 (empresa 1): "Totem de entrada em aço 2,50 m", sem estrutura; recebe a planilha modelo do front
//     (public/planilhas/modelo_estrutura.xlsx), que usa os materiais criados aqui e cria os que faltam
// Sozinho: node demo/dados/ppcp_gerador_importador.js (refaz os pedidos OPD-20x e desfaz a importação do totem).
const u = require('./util');
const { criarPedido } = require('./ppcp_ordem_producao');

const PRODUTOS = [
	['TOT-250', 'Totem de entrada em aço 2,50 m', 'UN'],
	['TUB-30', 'Tubo quadrado galvanizado 30 mm (metro)', 'M'],
	['CHA-12', 'Chapa de aço 1,2 mm (m²)', 'M2'],
	['TIN-05', 'Pintura epóxi azul (m²)', 'M2'],
];
// Criados pela planilha modelo: saem ao refazer
const DA_PLANILHA = ['TOT-250-01', 'TOT-250-02', 'TOT-250-03'];

async function limpar() {
	const T = u.T;
	const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE ID_INTERNA LIKE 'OPD-20%'`)).map((l) => l.c);
	if (pedidos.length) {
		const ops = (await u.sql(`SELECT DISTINCT PRODUCAO c FROM ${T('producao', 'ped_prod')} WHERE PEDIDO IN (?)`, [pedidos])).map((l) => l.c);
		if (ops.length) {
			for (const t of ['ajuste_empenho', 'ped_prod', 'operacao_producao', 'apontamento', 'carac_prod']) await u.sql(`DELETE FROM ${T('producao', t)} WHERE PRODUCAO IN (?)`, [ops]);
			await u.sql(`DELETE FROM ${T('producao', 'producoes')} WHERE CODIGO IN (?)`, [ops]);
		}
		await u.sql(`DELETE FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO IN (?)`, [pedidos]);
		await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?)`, [pedidos]);
	}
	const refs = [...PRODUTOS.map((p) => p[0]), ...DA_PLANILHA];
	const produtos = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL IN (?)`, [refs])).map((l) => l.c);
	if (!produtos.length) return;
	await u.sql(`DELETE FROM ${T('publico', 'com_prod')} WHERE PRODUTO IN (?) OR SUBPRODUTO IN (?)`, [produtos, produtos]);
	await u.sql(`DELETE FROM ${T('producao', 'itemoperacao')} WHERE OPERACAO IN (SELECT CODIGO FROM ${T('producao', 'operacoes')} WHERE COD_PRODUTO IN (?))`, [produtos]);
	await u.sql(`DELETE FROM ${T('producao', 'operacoes')} WHERE COD_PRODUTO IN (?)`, [produtos]);
	await u.sql(`DELETE FROM ${T('principal', 'prod_setor')} WHERE PRODUTO IN (?)`, [produtos]);
	await u.sql(`DELETE FROM ${T('publico', 'prod_tabprecos')} WHERE PRODUTO IN (?)`, [produtos]).catch(() => {});
	await u.sql(`DELETE FROM ${T('publico', 'unid_prod')} WHERE PRODUTO IN (?)`, [produtos]);
	await u.sql(`DELETE FROM ${T('publico', 'cad_prod')} WHERE CODIGO IN (?)`, [produtos]);
}

async function gerar() {
	const T = u.T;
	await limpar();
	const unidades = Object.fromEntries((await u.sql(`SELECT TRIM(SIGLA) s, CODIGO c FROM ${T('publico', 'cad_unid')}`)).map((l) => [l.s, l.c]));
	const [base] = await u.sql(`SELECT GRUPO g, SUBGRUPO s, MARCA m, CATEGORIA c, CLASS_FISCAL f FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = 'PCP-07'`);
	const ids = {};
	for (const [ref, descricao, sigla] of PRODUTOS) {
		const r = await u.sql(`INSERT INTO ${T('publico', 'cad_prod')} (DESCRICAO, NUM_ORIGINAL, GRUPO, SUBGRUPO, MARCA, CATEGORIA, CLASS_FISCAL, TIPO, ATIVO, APLICACAO, ORIGEM, DATA_CADASTRO)
			VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'S', '', '0', CURDATE())`, [descricao, ref, base.g, base.s, base.m, base.c, base.f]);
		ids[ref] = r.insertId;
		await u.sql(`INSERT INTO ${T('publico', 'unid_prod')} (PRODUTO, ITEM, CODUNID, SIGLA, DESCRICAO, PADR_ENT, PADR_SAI) VALUES (?, 1, ?, ?, ?, 'S', 'S')`, [r.insertId, unidades[sigla], sigla, sigla]);
	}
	for (const l of await u.sql(`SELECT NUM_ORIGINAL r, CODIGO c FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL IN ('PCP-07', 'PCP-09')`)) ids[l.r] = l.c;
	const [modelo] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE TIPO = '1' AND SITUACAO = 'AI' AND ID_INTERNA NOT LIKE 'OPD-%' ORDER BY CODIGO LIMIT 1`);
	await criarPedido(modelo.c, { marca: 'OPD-201', cliente: 4, filial: 1, situacao: 'AI', tipo: '1', itens: [['PCP-07', 2, null], ['PCP-09', 1, null]] }, ids, 0, null);
	await criarPedido(modelo.c, { marca: 'OPD-202', cliente: 2, filial: 1, situacao: 'AI', tipo: '1', itens: [['TOT-250', 1, null]] }, ids, 0, null);
	// O item copiado traz a unidade do pedido modelo
	await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET UNIDADE = 'UN' WHERE ORCAMENTO IN (SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE ID_INTERNA LIKE 'OPD-20%')`);
	return { pedidos: 2, produtos: PRODUTOS.length };
}

module.exports = { gerar };
if (require.main === module) gerar().then((r) => { console.log(r); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
