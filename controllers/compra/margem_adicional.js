const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosMargem = require('./margem_adicional_filtros');

/*
 * Compras / Estoque > Custos e preços > Margens adicionais (comp_margem, banco público; no desktop,
 * "Composições da margem"). A soma dos percentuais forma a margem adicional do produto, que entra no preço
 * junto com o LBV (o produto pode ter percentual próprio por tabela em margem_prod).
 * Tipo diferente de Outro (Comissões, Impostos, Taxas): a descrição é o nome do tipo e o percentual fica 0,
 * como no desktop. Margem ligada a produto, grade ou faturamento não é excluída: o caminho é inativar
 * (coluna ATIVO de scripts_banco/script_margens_niveis.sql).
 * O GET não confere permissão (listas de outras telas).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > Produtos > 339 - Composições da margem
const PERMISSAO_NOVO = '339.02';
const PERMISSAO_ALTERAR = '339.03';
const PERMISSAO_EXCLUIR = '339.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 339 - Composições da margem';

const { TIPOS, DESPESAS } = filtrosMargem;
const PERC_MAXIMO = 99.999;

// A coluna ATIVO só existe depois do script; até lá toda margem conta como ativa (a API não quebra)
const cacheAtivo = bancoEmpresa.porEmpresa(() => ({ tem: false }));
async function temAtivo() {
	const cache = cacheAtivo();
	if (cache.tem) return true;
	const [linha] = await publico.query(
		"SELECT COUNT(*) qtd FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'comp_margem' AND COLUMN_NAME = 'ATIVO'",
		{ type: QueryTypes.SELECT }
	);
	cache.tem = Number(linha.qtd) > 0;
	return cache.tem;
}

const select = (ativo) => `SELECT comp_margem.CODIGO codigo, comp_margem.DESCRICAO descricao, comp_margem.PERC perc,
	comp_margem.TIPO tipo, comp_margem.DESPESA despesa, ${filtrosMargem.ATIVO(ativo)} ativo,
	${filtrosMargem.QTD_PRODUTOS} qtd_produtos`;
const ORDENACOES = {
	codigo: 'comp_margem.CODIGO', descricao: 'comp_margem.DESCRICAO', perc: 'comp_margem.PERC', tipo: 'comp_margem.TIPO',
	despesa: 'comp_margem.DESPESA', ativo: 'ativo', qtd_produtos: 'qtd_produtos',
};

const LOG = {
	tabela: 'comp_margem',
	entidade: 'Margem adicional',
	rotulos: { descricao: 'Descrição', tipo: 'Tipo', despesa: 'Despesa', perc: 'Percentual (%)', ativo: 'Situação' },
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} margens adicionais.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const numero = (m) => ({ ...m, perc: Number(m.perc), qtd_produtos: Number(m.qtd_produtos || 0) });
const paraLog = (m) => ({
	descricao: m.descricao, tipo: TIPOS[m.tipo] || m.tipo, despesa: DESPESAS[m.despesa] || m.despesa,
	perc: Number(m.perc).toLocaleString('pt-BR', { minimumFractionDigits: 3 }), ativo: m.ativo === 'N' ? 'Inativa' : 'Ativa',
});

/** Margem com os usos (produtos, grades e itens de faturamentos/movimentos). */
async function buscar(codigos) {
	const ativo = await temAtivo();
	const linhas = await publico.query(
		`${select(ativo)}, ${filtrosMargem.QTD_GRADES} qtd_grades, ${filtrosMargem.QTD_MOVIMENTOS()} qtd_movimentos
		   FROM comp_margem WHERE comp_margem.CODIGO IN (:codigos)`,
		{ replacements: { codigos }, type: QueryTypes.SELECT }
	);
	return linhas.map((m) => ({ ...numero(m), qtd_grades: Number(m.qtd_grades), qtd_movimentos: Number(m.qtd_movimentos) }));
}

const emUso = (m) => m.qtd_produtos > 0 || m.qtd_grades > 0 || m.qtd_movimentos > 0;
function descreverUso(m) {
	const usos = [];
	if (m.qtd_produtos > 0) usos.push(`${m.qtd_produtos} produto(s)`);
	if (m.qtd_grades > 0) usos.push(`${m.qtd_grades} grade(s)`);
	if (m.qtd_movimentos > 0) usos.push(`${m.qtd_movimentos} item(ns) de faturamentos/movimentos`);
	return usos.join(', ');
}

function lerPercentual(valor) {
	if (valor === null || valor === undefined || valor === '') return 0;
	const t = String(valor).trim();
	const n = typeof valor === 'number' ? valor : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : NaN;
}

async function montarDados(body, codigoAtual = null) {
	const tipo = Object.keys(TIPOS).includes(body.tipo) ? body.tipo : 'O';
	const despesa = Object.keys(DESPESAS).includes(body.despesa) ? body.despesa : 'V';
	// Comissões, impostos e taxas: descrição = nome do tipo e percentual 0 (como no desktop)
	const descricao = tipo === 'O' ? String(body.descricao ?? '').trim() : TIPOS[tipo];
	const perc = tipo === 'O' ? lerPercentual(body.perc) : 0;
	const problemas = [];

	if (!Object.keys(TIPOS).includes(body.tipo)) problemas.push('Escolha o tipo da margem');
	if (!Object.keys(DESPESAS).includes(body.despesa)) problemas.push('Escolha se a despesa é fixa ou variável');
	if (!descricao) problemas.push('Informe a descrição');
	else if (descricao.length > 50) problemas.push('A descrição deve ter até 50 caracteres');
	else {
		const [outra] = await publico.query(
			`SELECT CODIGO codigo FROM comp_margem WHERE LOWER(TRIM(DESCRICAO)) = LOWER(:descricao) ${codigoAtual ? 'AND CODIGO <> :codigoAtual' : ''} LIMIT 1`,
			{ replacements: { descricao, codigoAtual }, type: QueryTypes.SELECT }
		);
		if (outra) {
			problemas.push(tipo === 'O'
				? `Já existe uma margem adicional com esta descrição (código ${outra.codigo})`
				: `Já existe a margem do tipo ${descricao} (código ${outra.codigo}); cada tipo diferente de "Outro" é cadastrado uma vez só`);
		}
	}
	if (Number.isNaN(perc)) problemas.push('Percentual inválido');
	else if (perc < 0 || perc > PERC_MAXIMO) problemas.push('O percentual deve ficar entre 0 e 99,999%');

	return { dados: { descricao, tipo, despesa, perc: Number.isNaN(perc) ? 0 : perc, ativo: body.ativo === 'N' ? 'N' : 'S' }, problemas };
}

/** GET /margem_adicional/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosMargem.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const ativo = await temAtivo();
		const where = ['1 = 1'];
		const repl = {};

		const texto = String(q.texto || '').trim();
		if (texto) {
			repl.texto = `%${texto}%`;
			const busca = ['comp_margem.DESCRICAO LIKE :texto'];
			if (/^\d{1,9}$/.test(texto)) { busca.push('comp_margem.CODIGO = :codigo'); repl.codigo = Number(texto); }
			where.push(`(${busca.join(' OR ')})`);
		}
		if (['S', 'N'].includes(q.ativo)) { where.push(`${filtrosMargem.ATIVO(ativo)} = :ativo`); repl.ativo = q.ativo; }
		if (Object.keys(TIPOS).includes(q.tipo)) { where.push('comp_margem.TIPO = :tipo'); repl.tipo = q.tipo; }
		if (Object.keys(DESPESAS).includes(q.despesa)) { where.push('comp_margem.DESPESA = :despesa'); repl.despesa = q.despesa; }

		// Filtro avançado (JSON, catálogo em ./margem_adicional_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosMargem.campos(ativo), { permitido: await filtrosMargem.permitido(req) });
				if (compilado.sql) where.push(sqlComValores(compilado, (v) => publico.escape(v)));
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const condicao = where.join(' AND ');
		const [{ total }] = await publico.query(`SELECT COUNT(*) total FROM comp_margem WHERE ${condicao}`, { replacements: repl, type: QueryTypes.SELECT });
		if (q.somente_total === '1') return res.json({ total });

		// Colunas escolhidas na grid que não vêm no SELECT padrão (devolvidas como col_<chave>)
		const catalogo = filtrosMargem.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];

		let ordem = 'comp_margem.DESCRICAO ASC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) ordem = `${ORDENACOES[pedida.campo]} ${direcao}`;
			else if (pedida && extras.includes(pedida.campo)) ordem = `\`col_${pedida.campo}\` ${direcao}`;
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const data = await publico.query(
			`${select(ativo)}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')} FROM comp_margem WHERE ${condicao} ORDER BY ${ordem}, comp_margem.CODIGO ASC${pagina}`,
			{ replacements: repl, type: QueryTypes.SELECT }
		);
		// Soma dos percentuais das margens filtradas (a margem adicional padrão de um produto sem margem própria)
		const [{ soma }] = await publico.query(`SELECT COALESCE(SUM(comp_margem.PERC), 0) soma FROM comp_margem WHERE ${condicao}`, { replacements: repl, type: QueryTypes.SELECT });
		res.json({ total, soma_perc: Number(soma), data: data.map(numero) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [margem] = codigo > 0 ? await buscar([codigo]) : [];
		if (!margem) return res.status(404).json({ message: 'Margem adicional não encontrada.' });
		res.json(margem);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Nova (339.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		const ativo = await temAtivo();
		const [codigo] = await publico.query(
			`INSERT INTO comp_margem (DESCRICAO, PERC, TIPO, DESPESA${ativo ? ', ATIVO' : ''}) VALUES (:descricao, :perc, :tipo, :despesa${ativo ? ', :ativo' : ''})`,
			{ replacements: dados, type: QueryTypes.INSERT }
		);
		const [margem] = await buscar([codigo]);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(margem), descricao: margem.descricao });
		res.json(margem);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (339.03)');
	const id = req.params.id;
	try {
		const codigo = Number(helper.verificarDecodificarPk(id)) || 0;
		const [atual] = codigo > 0 ? await buscar([codigo]) : [];
		if (!atual) return res.status(404).json({ message: `Margem adicional ${id} não encontrada.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		const ativo = await temAtivo();
		await publico.query(
			`UPDATE comp_margem SET DESCRICAO = :descricao, PERC = :perc, TIPO = :tipo, DESPESA = :despesa${ativo ? ', ATIVO = :ativo' : ''} WHERE CODIGO = :codigo`,
			{ replacements: { ...dados, codigo }, type: QueryTypes.UPDATE }
		);
		const [depois] = await buscar([codigo]);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (339.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0).filter((c) => c > 0);
	try {
		if (!codigos.length) return res.status(404).json({ message: 'Margem(ns) adicional(is) não encontrada(s).' });
		const margens = await buscar(codigos);
		if (!margens.length) return res.status(404).json({ message: `Margem(ns) adicional(is) ${id} não encontrada(s).` });

		// Tudo ou nada: margem ligada a produto/grade ou usada em faturamentos não é excluída
		const usadas = margens.filter(emUso);
		if (usadas.length) {
			return res.status(409).json({
				message: `Nenhuma margem foi excluída. Em uso: ${usadas.map((m) => `${m.codigo} - ${m.descricao} (${descreverUso(m)})`).join('; ')}. Desmarque ${usadas.length === 1 ? 'esta margem' : 'estas margens'} e exclua as demais, ou inative o cadastro.`,
				em_uso: usadas.map((m) => ({ codigo: m.codigo, descricao: m.descricao, produtos: m.qtd_produtos, grades: m.qtd_grades, movimentos: m.qtd_movimentos })),
			});
		}

		await publico.query('DELETE FROM comp_margem WHERE CODIGO IN (:codigos)', { replacements: { codigos: margens.map((m) => m.codigo) }, type: QueryTypes.DELETE });
		for (const m of margens) await auditoria.registrar(req, { ...LOG, registroId: m.codigo, acao: 'E', antes: paraLog(m), descricao: m.descricao });
		res.json({ message: `${margens.length} margem(ns) adicional(is) removida(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
