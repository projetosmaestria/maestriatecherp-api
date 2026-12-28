const helper = require('../../../utils/helper.util');
const unidades = require('../../../services/estoque/unidades');
const { catalogoPublico } = require('../../../utils/filtro_avancado');
const tela = require('../../../controllers/compra/movimentacao_estoque_filtros');
const estoque = require('./estoque');
const c = require('./comum');

/*
 * Fonte "Movimentação de estoque" do gerador de relatórios: um movimento por linha (principal.mvto_produtos "m"), com as
 * regras da tela Movimentação de estoque: só o que mexeu no estoque (entrada ou saída, não cancelado), nos setores das
 * empresas liberadas e do usuário (051.01). A empresa é a do setor, que pode não ser a da nota.
 *
 * As linhas de quantidade zero (o balanço e o corretor de estoque gravam milhares) ficam de fora. A transferência tem duas
 * linhas, a saída da origem e a entrada no destino. Quantidade e custo já estão na unidade base. Custo só o médio: o último
 * custo não é gravado nas transferências. Saldo anterior e acumulado ficam no Extrato de produtos e na Evolução do estoque.
 */

const CUSTOS = tela.PERMISSAO_CUSTOS;
const controller = () => require('../../../controllers/compra/movimentacao_estoque');

const NOTA = "m.TIPO IN ('F', 'ORIGEM')";
const INTERNO = "m.TIPO IN ('T', 'Q')";
// Junções pedidas pelos campos (campo.precisa); todas por chave única: não repetem o movimento
const JUNCOES = {
	nota: () => `LEFT JOIN ${c.PRI()}.cad_nf n ON ${NOTA} AND n.CODIGO = m.CHAVE_MVTO`,
	interno: () => `LEFT JOIN ${c.PRI()}.movinterno i ON ${INTERNO} AND i.CODIGO = m.CHAVE_MVTO`,
	acerto: () => `LEFT JOIN ${c.PRI()}.ace_hist ah ON m.TIPO = 'A' AND ah.TIPO = 'A' AND ah.ITEM = m.ITEM`,
};

// O acerto não tem chave: o número dele é o ITEM
const NUMERO = "IF(m.TIPO = 'A' AND m.CHAVE_MVTO = 0, m.ITEM, NULLIF(m.CHAVE_MVTO, 0))";
const parte = (lado, expr) => `IF(m.ENT_SAI = '${lado}', ${expr}, 0)`;
const liquido = (expr) => `(IF(m.ENT_SAI = 'E', 1, -1) * ${expr})`;
const VALOR = '(m.QUANTIDADE * m.CUSTO_MEDIO)';
const nomeColaborador = (coluna) => `(SELECT ${c.nomePessoa('v')} FROM ${c.PUB()}.cad_vend v WHERE v.CODIGO = ${coluna} AND ${coluna} > 0)`;
const PARTICIPANTE = () => `IF(n.CLI_FOR = 'F',
	(SELECT ${c.nomeFornecedor('f')} FROM ${c.PUB()}.cad_forn f WHERE f.CODIGO = n.CODIGO_CLI_FOR),
	(SELECT ${c.nomePessoa('cl')} FROM ${c.PUB()}.cad_clie cl WHERE cl.CODIGO = n.CODIGO_CLI_FOR))`;

function campos() {
	const v = 'Movimento';
	const d = 'Documento';
	const k = 'Custos';
	const tipo = c.casos('m.TIPO', controller().TIPOS);
	const { produto, produto_codigo, num_fabricante, num_original, grupo, categoria, ult_fornecedor } = estoque.campos();
	const valor = (rotulo, sql, ajuda) => c.moeda(rotulo, k, sql, { permissao: CUSTOS, ajuda });
	return {
		data: c.data('Data', 'm.DATA_MVTO', v),
		hora: c.texto('Hora', v, "TIME_FORMAT(m.HORA_MVTO, '%H:%i')", { agrupa: false }),
		tipo: c.texto('Tipo de movimentação', v, tipo, { chave: 'm.TIPO' }),
		ent_sai: c.texto('Entrada ou saída', v, "IF(m.ENT_SAI = 'E', 'Entrada', 'Saída')", { chave: 'm.ENT_SAI' }),
		setor: c.texto('Setor', v, c.limpo('s.NOME'), { chave: 'm.SETOR', distintos: 'Setores' }),
		empresa: { ...c.empresa(v, 's.FILIAL'), rotulo: 'Empresa do setor' },
		entradas: c.quantidade('Entradas', v, parte('E', 'm.QUANTIDADE'), { ajuda: 'Na unidade base do produto.' }),
		saidas: c.quantidade('Saídas', v, parte('S', 'm.QUANTIDADE'), { ajuda: 'Na unidade base do produto.' }),
		diferenca: c.quantidade('Entradas menos saídas', v, liquido('m.QUANTIDADE'), { ajuda: 'O que o estoque aumentou ou diminuiu. Não é o saldo do estoque.' }),

		produto: { ...produto, sql: "COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), m.PRODUTO)", chave: 'm.PRODUTO' },
		produto_codigo: { ...produto_codigo, sql: 'm.PRODUTO' },
		num_fabricante, num_original,
		unidade: c.texto('Unidade base', 'Produto', unidades.sql.siglaBase('m.PRODUTO'), { vazio: 'Sem unidade' }),
		grupo,
		marca: c.vinculo('Marca', 'Produto', 'p.MARCA', c.limpo('ma.DESCRICAO'), 'Sem marca'),
		categoria, ult_fornecedor,

		documento: c.texto('Documento', d, `CONCAT(CASE WHEN ${NOTA} THEN 'Nota fiscal' WHEN m.LOTE_MONTAGEM_ID > 0 THEN 'Lote de montagem' ELSE ${tipo} END, ' nº ',
			CASE WHEN ${NOTA} THEN n.NUMERO_NF WHEN m.LOTE_MONTAGEM_ID > 0 THEN m.LOTE_MONTAGEM_ID ELSE ${NUMERO} END)`, {
			chave: `CASE WHEN ${NOTA} THEN CONCAT('F/', m.CHAVE_MVTO) WHEN m.LOTE_MONTAGEM_ID > 0 THEN CONCAT('L/', m.LOTE_MONTAGEM_ID) ELSE CONCAT(m.TIPO, '/', ${NUMERO}) END`,
			vazio: 'Sem documento', distintos: 'Documentos', precisa: 'nota',
		}),
		numero_nf: { rotulo: 'Número da nota', grupo: d, tipo: 'numero', sql: 'n.NUMERO_NF', chave: 'n.CODIGO', distintos: 'Notas', precisa: 'nota' },
		participante: c.texto('Cliente ou fornecedor', d, PARTICIPANTE(), { chave: "CONCAT(n.CLI_FOR, '/', NULLIF(n.CODIGO_CLI_FOR, 0))", vazio: 'Sem cliente ou fornecedor', precisa: 'nota' }),
		transacao: c.texto('Transação', d, `(SELECT ${c.limpo('t.NOME')} FROM ${c.PRI()}.transacoes t WHERE t.CODIGO = n.TRANSACAO AND t.FILIAL = n.FILIAL)`,
			{ chave: "CONCAT(n.FILIAL, '/', n.TRANSACAO)", vazio: 'Sem transação', precisa: 'nota' }),
		cfop: c.texto('CFOP', d, c.limpo('m.CFOP'), { vazio: 'Sem CFOP' }),

		requerente: c.vinculo('Requerente', 'Transferência e requisição', 'i.REQUERENTE', nomeColaborador('i.REQUERENTE'), 'Sem requerente', { precisa: 'interno' }),
		setor_destino: c.vinculo('Setor de destino ou requisitante', 'Transferência e requisição', 'i.DESTINO', c.nomeDe(`${c.PRI()}.setores`, 'i.DESTINO'), 'Sem setor de destino', { precisa: 'interno' }),
		colaborador_acerto: c.vinculo('Colaborador do acerto', 'Acerto', 'ah.USUARIO', nomeColaborador('ah.USUARIO'), 'Sem colaborador', { precisa: 'acerto' }),
		historico_acerto: c.texto('Histórico do acerto', 'Acerto', c.limpo('ah.HISTORICO'), { agrupa: false, precisa: 'acerto' }),

		custo_medio: c.moeda('Custo médio do movimento', k, 'm.CUSTO_MEDIO', { somar: false, permissao: CUSTOS, ajuda: 'O gravado no movimento, por unidade base.' }),
		valor_entradas: valor('Valor das entradas', parte('E', VALOR), 'Quantidade × custo médio gravado no movimento.'),
		valor_saidas: valor('Valor das saídas', parte('S', VALOR), 'Quantidade × custo médio gravado no movimento.'),
		valor_diferenca: valor('Valor das entradas menos saídas', liquido(VALOR), 'Movimento sem custo gravado conta como zero.'),
	};
}

/** Os filtros da aba Movimentações da tela, mais os da requisição, do acerto e do custo; o local depende dos setores da tela. */
function filtros() {
	const { local_setor, ...daTela } = Object.getOwnPropertyDescriptors(tela.camposMovimentos());
	const interno = (nome) => `(SELECT ${nome} FROM ${c.PRI()}.movinterno i WHERE ${INTERNO} AND i.CODIGO = m.CHAVE_MVTO)`;
	const g = 'Transferência e requisição';
	return Object.defineProperties({
		requerente: { rotulo: 'Requerente', grupo: g, tipo: 'texto', sql: interno(nomeColaborador('i.REQUERENTE')) },
		setor_destino: { rotulo: 'Setor de destino ou requisitante', grupo: g, tipo: 'texto', sql: interno(c.nomeDe(`${c.PRI()}.setores`, 'i.DESTINO')) },
		historico_acerto: { rotulo: 'Histórico do acerto', grupo: 'Acerto', tipo: 'texto', sql: `(SELECT ah.HISTORICO FROM ${c.PRI()}.ace_hist ah WHERE m.TIPO = 'A' AND ah.TIPO = 'A' AND ah.ITEM = m.ITEM)` },
		sem_custo: { rotulo: 'Sem custo', grupo: 'Movimentação', tipo: 'sn', sql: "IF(m.CUSTO_MEDIO = 0, 'S', 'N')", permissao: CUSTOS, ajuda: 'Movimentos sem custo médio gravado, que entram com valor zero.' },
	}, daTela);
}

async function listas(req) {
	const { consultar } = controller().comum;
	const onde = (await estoque.condicaoSetores(req)).join(' AND ') || '1 = 1';
	const setores = await consultar(`SELECT s.CODIGO codigo FROM ${c.PRI()}.setores s WHERE ${onde}`);
	const opcoes = { empresa: [], setor: [], ...(await tela.opcoesListas('movimentos', setores.map((s) => s.codigo))) };
	opcoes.ent_sai = opcoes.ent_sai.filter((o) => o.valor !== 'X'); // o que não mexeu no estoque não entra na fonte
	return c.doCatalogo(catalogoPublico(filtros(), () => true).map((x) => (opcoes[x.campo] ? { ...x, opcoes: opcoes[x.campo] } : x)));
}

async function acesso(req) {
	if (!(await helper.verificarPermissao('051.01', req.userId))) return c.negado('consultar a movimentação de estoque', controller().comum.CAMINHO_PERMISSAO, 'Consultar', '051.01');
	return { onde: await estoque.condicaoSetores(req), aviso: await c.avisoEmpresas(req) };
}

module.exports = {
	chave: 'estoque_movimentos', nome: 'Movimentação de estoque', modulo: 'Compras', nivel: 'movimento do produto',
	descricao: 'Entradas e saídas do estoque por nota, transferência, requisição, produção, acerto e balanço.',
	registro: ['m.DATA_MVTO', 'm.HORA_MVTO', 'm.CODIGO'],
	inicial: { colunas: ['data', 'tipo', 'documento', 'produto', 'setor', 'entradas', 'saidas'], totais: [{ campo: 'entradas', funcao: 'soma' }, { campo: 'saidas', funcao: 'soma' }] },
	datas: { data: { rotulo: 'Data do movimento', sql: 'm.DATA_MVTO' } },
	opcoes: {},
	// IFNULL: sem ele o MySQL 5.6 cruza os índices de CANCELADA e ENT_SAI em vez de partir da data
	condicoes: () => ["IFNULL(m.CANCELADA, 'N') = 'N'", "IFNULL(m.ENT_SAI, '') IN ('E', 'S')", 'm.QUANTIDADE <> 0', 'm.PRODUTO > 0'],
	de: (precisa = new Set()) => `${c.PRI()}.mvto_produtos m
	JOIN ${c.PRI()}.setores s ON s.CODIGO = m.SETOR
	LEFT JOIN ${c.PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
	LEFT JOIN ${c.PUB()}.cad_pgru g ON g.CODIGO = p.GRUPO
	LEFT JOIN ${c.PUB()}.cad_pmar ma ON ma.CODIGO = p.MARCA
	${Object.keys(JUNCOES).filter((k) => precisa.has(k)).map((k) => JUNCOES[k]()).join('\n	')}`,
	campos, filtros, listas, acesso,
};
