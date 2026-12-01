const Sequelize = require('sequelize');
const { QueryTypes, Op } = Sequelize;
const dbPrincipal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoqueMovimento = require('../estoque/movimento');

/*
 * Retalho apontado no fim da operação (painel de operações): cria o produto do retalho (grupo "Retalho", descrição do
 * produto de engenharia + sufixo), a unidade dele (a de fator 1 do produto de origem) e dá entrada no estoque (tipo P,
 * como a produção) pela rotina única de estoque, no setor do produto acabado da OP ou no setor padrão de produção
 * (setores.PADRAO_PRODUCAO = 'X', TCAD.SetorProducao do desktop). O registro do retalho (apon_retalho) é gravado na
 * transação do apontamento (services/ppcp/apontamento.registrarRetalho); este módulo roda depois do commit.
 */

const PROD = () => bancoEmpresa.banco('producao');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const q = (sql, replacements = {}, t = null) => dbPrincipal.query(sql, { type: QueryTypes.SELECT, replacements, transaction: t });

/** Setor de entrada do retalho de cada OP; 0 quando a OP não tem setor do acabado e não há setor padrão de produção. */
async function setorDaOp(producao) {
	const [linha] = await q(`SELECT IFNULL(SETOR_PRODUTO_ACABADO_ID, 0) setor FROM ${PROD()}.producoes WHERE CODIGO = :p`, { p: producao });
	if (linha && Number(linha.setor)) return Number(linha.setor);
	const [padrao] = await q(`SELECT CODIGO FROM ${PRI()}.setores WHERE PADRAO_PRODUCAO = 'X' AND ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
	return padrao ? Number(padrao.CODIGO) : 0;
}

/** Grupo de produto "Retalho" (nome exato retalho/retalhos, senão o primeiro que contém "retalho"); 0 se não há. */
async function grupoRetalho() {
	const ProdutoGrupo = require('../../models/compra/produto_grupo');
	let grupo = await ProdutoGrupo.findOne({
		where: Sequelize.where(Sequelize.fn('LOWER', Sequelize.fn('TRIM', Sequelize.col('NOME'))), { [Op.in]: ['retalho', 'retalhos'] }),
		order: [['ativo', 'DESC'], ['codigo', 'ASC']], raw: true,
	});
	if (!grupo || !grupo.codigo) {
		grupo = await ProdutoGrupo.findOne({
			where: Sequelize.where(Sequelize.fn('LOWER', Sequelize.col('NOME')), { [Op.like]: '%retalho%' }),
			order: [['ativo', 'DESC'], ['codigo', 'ASC']], raw: true,
		});
	}
	return grupo && grupo.codigo ? parseInt(grupo.codigo, 10) : 0;
}

/**
 * Cria o produto do retalho e dá a entrada no estoque. Devolve { codigo, descricao }. Lança o erro (quem chama
 * transforma em aviso: o apontamento já foi gravado).
 */
async function criarProduto({ producao, produtoEngenharia, quantidade, unidade, concatenacao, setor, momento, req, grupoId }) {
	const Produto = require('../../models/compra/produto');
	const origem = await Produto.findOne({ where: { codigo: produtoEngenharia }, attributes: ['codigo', 'descricao', 'grupo_id', 'subgrupo_id'], raw: true });
	const descComponente = origem && origem.descricao ? origem.descricao : `Produto ${produtoEngenharia}`;
	const descricao = `${descComponente} ${concatenacao || '- Retalho'}`;
	const ProdutoService = require('../compras/produto');
	// Produto novo pelo serviço do cadastro de produtos (custo zero de produto novo, como o cadastro; o custo não é
	// regravado aqui — o encerramento/entrada seguem pela rotina de estoque e o serviço de preços)
	const dadosProduto = {
		grupo_id: grupoId || (origem && origem.grupo_id ? parseInt(origem.grupo_id, 10) : 1),
		subgrupo_id: origem && origem.subgrupo_id ? parseInt(origem.subgrupo_id, 10) : 0,
		descricao, descr_reduz: descricao.substring(0, 20), num_fabricante: '', num_original: '', ult_custo: 0, custo_medio: 0, aplicacao: '',
		informacao_html: '', categoria_id: 0, marca_id: 0, id_projeto: null, id_atividade: null, peso: 0, tipo: 0, class_fiscal: 0, ativo: 'S',
		produto_sem_gtin: 'S', contr_lote_serie: 'N', ativar_dropship: 'N', cest: '0', mov_saldo: 'N', integrar_wapstore: 'N', origem: '0',
	};
	const criado = await ProdutoService.create(dadosProduto);
	const codigo = criado && criado.codigo ? parseInt(criado.codigo, 10) : 0;
	if (!codigo) throw new Error('não foi possível criar o produto do retalho');

	// Unidade: a de fator 1 do produto de origem (depois a padrão de entrada); o retalho nasce com ela, fator 1
	const UnidadeProduto = require('../../models/compra/unidade_produto');
	const [unidOrigem] = await UnidadeProduto.findAll({
		where: { produto: produtoEngenharia },
		order: [[Sequelize.literal('ABS(FATOR_QTDE - 1) < 0.0000001'), 'DESC'], [Sequelize.literal("PADR_ENT = 'S'"), 'DESC'], [Sequelize.literal('ITEM'), 'ASC']],
		limit: 1, raw: true,
	});
	const [codunid] = unidOrigem ? await q(`SELECT CODUNID FROM ${PUB()}.unid_prod WHERE CODIGO = :c`, { c: unidOrigem.codigo }) : [];
	const nova = await UnidadeProduto.create({
		produto: codigo, descricao: unidOrigem ? unidOrigem.descricao : (unidade || 'UN'), sigla: unidOrigem ? unidOrigem.sigla : (unidade || 'UND'),
		fracionavel: unidOrigem ? unidOrigem.fracionavel : 'S', fator_val: 1, fator_qtde: 1, padr_ent: 'S', padr_sai: 'S',
	});
	await dbPrincipal.query(`UPDATE ${PUB()}.unid_prod SET ITEM = 1, CODUNID = :codunid WHERE CODIGO = :c`,
		{ replacements: { c: nova.codigo, codunid: (codunid && codunid.CODUNID) || null } });

	const [unid] = await q(`SELECT ITEM, TRIM(SIGLA) SIGLA, FATOR_QTDE, FATOR_VAL FROM ${PUB()}.unid_prod WHERE PRODUTO = :p ORDER BY (PADR_ENT = 'S') DESC, ITEM LIMIT 1`, { p: codigo });
	await dbPrincipal.transaction(async (transaction) => {
		await estoqueMovimento.criarLinhasSetores(codigo, { transaction, req });
		if (quantidade > 0 && setor) {
			await estoqueMovimento.movimentar({
				chave: producao, item: codigo, tipo: 'P', entSai: 'E', produto: codigo, setor, quantidade,
				fatorQtde: unid ? Number(unid.FATOR_QTDE) || 1 : 1, fatorVal: unid ? Number(unid.FATOR_VAL) || 1 : 1,
				unidade: unid ? unid.SIGLA : (unidade || 'UN'), itemUnid: unid ? Number(unid.ITEM) || 0 : 0,
				dia: momento.dia, hora: momento.hora,
				complemento: `Retalho da Ordem Produção: ${producao} (ref. ${produtoEngenharia})`,
				documento: { tipo: 'RETALHO', chave: producao, item: codigo },
			}, { transaction, req });
		}
	});
	return { codigo, descricao };
}

/** Dados da etiqueta do retalho: cliente e obra do pedido da OP e o nome da empresa (filial) da OP. */
async function dadosEtiqueta(producao) {
	const dados = { cliente_codigo: '', cliente_nome: '', cliente_cidade: '', cliente_uf: '', obra: '', nome_fantasia: '' };
	const [op] = await q(`SELECT p.FILIAL, (SELECT pp.PEDIDO FROM ${PROD()}.ped_prod pp WHERE pp.PRODUCAO = p.CODIGO AND pp.PEDIDO > 0 LIMIT 1) PEDIDO
		FROM ${PROD()}.producoes p WHERE p.CODIGO = :p`, { p: producao });
	let filial = op ? Number(op.FILIAL) || 0 : 0;
	if (op && op.PEDIDO) {
		const [ped] = await q(`SELECT o.FILIAL, o.ID_INTERNA, o.ID_PROJETO, c.CODIGO, c.NOME, c.CIDADE, c.ESTADO, pj.DESCRICAO PROJETO
			FROM ${PRI()}.cad_orca o LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE LEFT JOIN ${PUB()}.projeto pj ON pj.ID_PROJETO = o.ID_PROJETO AND o.ID_PROJETO > 0
			WHERE o.CODIGO = :p`, { p: op.PEDIDO });
		if (ped) {
			filial = filial || Number(ped.FILIAL) || 0;
			Object.assign(dados, {
				cliente_codigo: ped.CODIGO ? String(ped.CODIGO) : '', cliente_nome: ped.NOME || '', cliente_cidade: ped.CIDADE || '', cliente_uf: ped.ESTADO || '',
				obra: ped.PROJETO || (ped.ID_INTERNA ? String(ped.ID_INTERNA) : ''),
			});
		}
	}
	// Empresa da OP (decisão 4: sem nome fixo); sem filial, a primeira empresa ativa
	const [emp] = await q(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL) nome FROM ${PRI()}.empresas
		WHERE ${filial ? 'FILIAL = :f' : "ATIVO = 'S'"} ORDER BY FILIAL LIMIT 1`, { f: filial });
	dados.nome_fantasia = emp ? emp.nome || '' : '';
	return dados;
}

module.exports = { setorDaOp, grupoRetalho, criarProduto, dadosEtiqueta };
