const helper = require('../../../utils/helper.util');
const filiais = require('../../../utils/filiais_usuario');
const unidades = require('../../../services/estoque/unidades');
const { catalogoPublico } = require('../../../utils/filtro_avancado');
const tela = require('../../../controllers/compra/movimentacao_estoque_filtros');
const c = require('./comum');

/*
 * Fonte "Estoque atual" do gerador de relatórios: um produto em um setor por linha (principal.prod_setor "ps"), com o saldo
 * gravado agora; por isso não tem período. Saldo em data passada, estoque real e reservas ficam nas telas de estoque.
 * Exige a 051.01; só os setores das empresas liberadas e, para quem tem setores vinculados, só eles (setoresDoUsuario de
 * movimentacao_estoque.js). Custos pedem a 009.11. Produtos zerados ficam de fora, a menos que o relatório peça.
 */

const CUSTOS = tela.PERMISSAO_CUSTOS;
const controller = () => require('../../../controllers/compra/movimentacao_estoque').comum;
// Na unidade base, como o painel de estoque: o saldo da linha pode estar em outra unidade
const SALDO = unidades.sql.saldoBase('ps', 'ups');
const MINIMO = 'IF(ps.ESTOQUE_MINIMO > 0, ps.ESTOQUE_MINIMO, p.ESTOQUE_MIN)';

function campos() {
	const p = 'Produto';
	const e = 'Estoque';
	return {
		produto: c.texto('Produto', p, "COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), ps.PRODUTO)", { chave: 'ps.PRODUTO', distintos: 'Produtos' }),
		produto_codigo: { rotulo: 'Código do produto', grupo: p, tipo: 'numero', sql: 'ps.PRODUTO', agrupa: false },
		num_fabricante: c.texto('Código de barras', p, c.limpo('p.NUM_FABRICANTE'), { agrupa: false }),
		num_original: c.texto('Referência', p, c.limpo('p.NUM_ORIGINAL'), { vazio: 'Sem referência' }),
		grupo: c.vinculo('Grupo', p, 'p.GRUPO', c.limpo('g.NOME'), 'Sem grupo'),
		marca: c.vinculo('Marca', p, 'p.MARCA', c.limpo('m.DESCRICAO'), 'Sem marca'),
		categoria: c.vinculo('Categoria', p, 'p.CATEGORIA', c.nomeDe(`${c.PUB()}.cad_categ`, 'p.CATEGORIA', { nome: 'DESCRICAO' }), 'Sem categoria'),
		ult_fornecedor: c.vinculo('Fornecedor da última compra', p, 'p.ULT_FORNECEDOR', `(SELECT ${c.nomeFornecedor('f')} FROM ${c.PUB()}.cad_forn f WHERE f.CODIGO = p.ULT_FORNECEDOR AND p.ULT_FORNECEDOR > 0)`, 'Sem fornecedor'),
		ativo: c.sn('Produto ativo', p, "IF(COALESCE(p.ATIVO, 'S') = 'N', 'N', 'S')"),
		ult_compra: c.data('Data da última compra', 'p.ULT_COMPRA', p),

		empresa: c.empresa(e, 's.FILIAL'),
		setor: c.texto('Setor', e, c.limpo('s.NOME'), { chave: 'ps.SETOR', distintos: 'Setores' }),
		local: c.texto('Localização no setor', e, c.limpo('ps.LOCAL_PRODUTO'), { vazio: 'Sem localização' }),
		estoque: c.quantidade('Estoque', e, SALDO, { ajuda: 'Na unidade base do produto.' }),
		estoque_minimo: c.quantidade('Estoque mínimo', e, MINIMO, { somar: false, ajuda: 'O do setor ou, sem ele, o do cadastro do produto.' }),
		abaixo_minimo: c.sn('Abaixo do mínimo', e, `IF(${MINIMO} > 0 AND ${SALDO} < ${MINIMO}, 'S', 'N')`),
		peso: c.quantidade('Peso (kg)', e, `(${SALDO} * IFNULL(p.PESO, 0))`),

		custo_medio: c.moeda('Custo médio', 'Custos', 'p.CUSTO_MEDIO', { somar: false, permissao: CUSTOS }),
		ult_custo: c.moeda('Último custo', 'Custos', 'p.ULT_CUSTO', { somar: false, permissao: CUSTOS }),
		valor_estoque: c.moeda('Valor do estoque', 'Custos', `(GREATEST(${SALDO}, 0) * IFNULL(p.CUSTO_MEDIO, 0))`, { permissao: CUSTOS, ajuda: 'Saldo × custo médio, setor a setor. Saldo negativo conta como zero e não abate o de outro setor.' }),
	};
}

/** Os campos do cadastro usados na tela; os calculados em memória e o local (que depende dos setores da tela) ficam de fora. */
function filtros() {
	const { local_setor, ...doProduto } = tela.camposPosicao();
	const e = 'Estoque';
	const lista = Object.defineProperties({
		empresa: { rotulo: 'Empresa', grupo: e, tipo: 'lista', sql: 's.FILIAL' },
		setor: { rotulo: 'Setor', grupo: e, tipo: 'lista', sql: 'ps.SETOR' },
		local: { rotulo: 'Localização no setor', grupo: e, tipo: 'texto', sql: 'ps.LOCAL_PRODUTO' },
		estoque: { rotulo: 'Estoque', grupo: e, tipo: 'numero', sql: SALDO },
		abaixo_minimo: { rotulo: 'Abaixo do mínimo', grupo: e, tipo: 'sn', sql: campos().abaixo_minimo.sql },
	}, Object.getOwnPropertyDescriptors(doProduto));
	for (const k of Object.keys(lista)) if (lista[k].calculado) delete lista[k];
	return lista;
}

const condicaoSetores = async (req) => {
	const { setoresDoUsuario } = controller();
	const vinculados = await setoresDoUsuario(req.userId);
	return [c.semAnd(await filiais.condicao(req, 's.FILIAL')), vinculados ? `s.CODIGO IN (${vinculados.map(Number).join(',')})` : ''].filter(Boolean);
};

async function listas(req) {
	const { consultar } = controller();
	const onde = (await condicaoSetores(req)).join(' AND ') || '1 = 1';
	const setores = await consultar(`SELECT s.CODIGO valor, CONCAT(TRIM(s.NOME), ' (', s.FILIAL, ')') texto, s.FILIAL filial FROM ${c.PRI()}.setores s WHERE ${onde} ORDER BY s.NOME`);
	const empresas = await consultar(`SELECT DISTINCT e.FILIAL valor, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) texto
		FROM ${c.PRI()}.empresas e JOIN ${c.PRI()}.setores s ON s.FILIAL = e.FILIAL WHERE ${onde} ORDER BY e.FILIAL`);
	const opcoes = { ...(await tela.opcoesListas('produtos', setores.map((s) => s.valor))), empresa: empresas, setor: setores.map(({ valor, texto }) => ({ valor, texto })) };
	return c.doCatalogo(catalogoPublico(filtros(), () => true).map((x) => (opcoes[x.campo] ? { ...x, opcoes: opcoes[x.campo] } : x)));
}

async function acesso(req) {
	const { CAMINHO_PERMISSAO } = controller();
	if (!(await helper.verificarPermissao('051.01', req.userId))) return c.negado('consultar o estoque', CAMINHO_PERMISSAO, 'Consultar', '051.01');
	return { onde: await condicaoSetores(req), aviso: await c.avisoEmpresas(req) };
}

module.exports = {
	chave: 'estoque', nome: 'Estoque atual', modulo: 'Compras', nivel: 'produto no setor',
	descricao: 'Saldo atual dos produtos em cada setor, com mínimo, localização e valor.',
	registro: ['p.DESCRICAO', 'ps.PRODUTO', 'ps.CODIGO'],
	inicial: { colunas: ['produto_codigo', 'produto', 'setor', 'estoque'], totais: [{ campo: 'estoque', funcao: 'soma' }] },
	datas: {}, // posição atual: sem período
	opcoes: { incluir_zerados: { rotulo: 'Incluir produtos com estoque zerado' } },
	condicoes: (opcoes = {}) => ['ps.LIG_COD_REFERENCIA = 0', ...(opcoes.incluir_zerados === 'S' ? [] : ['ps.ESTOQUE <> 0'])],
	de: () => `${c.PRI()}.prod_setor ps
	JOIN ${c.PRI()}.setores s ON s.CODIGO = ps.SETOR
	LEFT JOIN ${c.PUB()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
	LEFT JOIN ${c.PUB()}.cad_prod p ON p.CODIGO = ps.PRODUTO
	LEFT JOIN ${c.PUB()}.cad_pgru g ON g.CODIGO = p.GRUPO
	LEFT JOIN ${c.PUB()}.cad_pmar m ON m.CODIGO = p.MARCA`,
	campos, filtros, listas, acesso, condicaoSetores,
};
