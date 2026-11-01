const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosNivel = require('./nivel_filtros');

/*
 * Compras / Estoque > Custos e preços > Níveis de margem (niveis, banco público).
 * O produto guarda a letra do nível (cad_prod.NIVEL e prod_tabprecos.NIVEL: a primeira letra da sigla) e cada
 * tabela de preços guarda o LBV padrão de cada nível (tab_precos_niveis.NIVEL = código do nível). Por isso a
 * sigla tem 1 letra, é única e não muda enquanto o nível estiver em uso. As colunas legadas (PADRAO, FORMULA,
 * AJUSTE_*, LBC/LBV_MARGEM_*) não são usadas pelo desktop atual e ficam fora da tela.
 * O GET não confere permissão (listas de níveis de outras telas, como produtos e tabelas de preços).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > Produtos > 372 - Níveis
// (o desktop confere a 005 por engano; o SAX Web usa a 372, a do item do menu)
const PERMISSAO_NOVO = '372.02';
const PERMISSAO_ALTERAR = '372.03';
const PERMISSAO_EXCLUIR = '372.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 372 - Níveis';

const SELECT = `SELECT niveis.CODIGO codigo, TRIM(niveis.SIGLA) sigla, niveis.DESCRICAO descricao, niveis.ATIVO ativo,
	IF(niveis.DATA_CADASTRO > '1900-01-01', niveis.DATA_CADASTRO, NULL) data_cadastro,
	${filtrosNivel.QTD_PRODUTOS} qtd_produtos, ${filtrosNivel.QTD_TABELAS} qtd_tabelas`;
const ORDENACOES = {
	codigo: 'niveis.CODIGO', sigla: 'niveis.SIGLA', descricao: 'niveis.DESCRICAO', ativo: 'niveis.ATIVO',
	qtd_produtos: 'qtd_produtos', qtd_tabelas: 'qtd_tabelas',
};

const LOG = {
	tabela: 'niveis',
	entidade: 'Nível de margem',
	rotulos: { sigla: 'Sigla', descricao: 'Descrição', ativo: 'Situação' },
	ignorar: ['qtd_produtos', 'qtd_tabelas', 'qtd_precos', 'tabelas'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} níveis de margem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const paraLog = (n) => ({ sigla: n.sigla, descricao: n.descricao, ativo: n.ativo === 'N' ? 'Inativo' : 'Ativo' });

/** Nível com os usos (produtos, preços por tabela e LBV padrão de cada tabela). */
async function buscar(codigo) {
	const [nivel] = await publico.query(`${SELECT}, ${filtrosNivel.QTD_PRECOS} qtd_precos FROM niveis WHERE niveis.CODIGO = :codigo`,
		{ replacements: { codigo }, type: QueryTypes.SELECT });
	if (!nivel) return null;
	nivel.tabelas = (await publico.query(
		`SELECT tn.TAB_PRECO tabela, TRIM(t.DESCRICAO) descricao, tn.LBV_PADRAO lbv
		   FROM tab_precos_niveis tn LEFT JOIN tab_precos t ON t.CODIGO = tn.TAB_PRECO
		  WHERE tn.NIVEL = :codigo ORDER BY t.DESCRICAO`,
		{ replacements: { codigo }, type: QueryTypes.SELECT }
	)).map((t) => ({ ...t, lbv: Number(t.lbv) }));
	return nivel;
}

const emUso = (n) => Number(n.qtd_produtos) > 0 || Number(n.qtd_precos) > 0 || Number(n.qtd_tabelas) > 0;

function descreverUso(n) {
	const usos = [];
	if (Number(n.qtd_produtos) > 0) usos.push(`${n.qtd_produtos} produto(s)`);
	if (Number(n.qtd_precos) > 0 && !(Number(n.qtd_produtos) > 0)) usos.push(`${n.qtd_precos} preço(s) de produtos`);
	if (Number(n.qtd_tabelas) > 0) usos.push(`LBV padrão em ${n.qtd_tabelas} tabela(s) de preços`);
	return usos.join(', ');
}

async function montarDados(body, codigoAtual = null) {
	const sigla = String(body.sigla ?? '').trim().toUpperCase();
	const descricao = String(body.descricao ?? '').trim();
	const problemas = [];

	if (!sigla) problemas.push('Informe a sigla');
	else if (!/^[A-Z]$/.test(sigla)) problemas.push('A sigla deve ser uma única letra, de A a Z (é a letra gravada no produto)');
	else {
		// Os produtos guardam só a primeira letra: siglas antigas com mais letras também contam
		const [outro] = await publico.query(
			`SELECT CODIGO codigo, DESCRICAO descricao FROM niveis WHERE UPPER(LEFT(TRIM(SIGLA), 1)) = :sigla ${codigoAtual ? 'AND CODIGO <> :codigoAtual' : ''} LIMIT 1`,
			{ replacements: { sigla, codigoAtual }, type: QueryTypes.SELECT }
		);
		if (outro) problemas.push(`A sigla ${sigla} já é usada pelo nível ${outro.codigo} (${outro.descricao})`);
	}

	if (!descricao) problemas.push('Informe a descrição');
	else if (descricao.length > 200) problemas.push('A descrição deve ter até 200 caracteres');
	else {
		const [outro] = await publico.query(
			`SELECT CODIGO codigo FROM niveis WHERE LOWER(TRIM(DESCRICAO)) = LOWER(:descricao) ${codigoAtual ? 'AND CODIGO <> :codigoAtual' : ''} LIMIT 1`,
			{ replacements: { descricao, codigoAtual }, type: QueryTypes.SELECT }
		);
		if (outro) problemas.push(`Já existe um nível com esta descrição (código ${outro.codigo})`);
	}

	return { dados: { sigla, descricao, ativo: body.ativo === 'N' ? 'N' : 'S' }, problemas };
}

/** GET /nivel/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosNivel.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = ['1 = 1'];
		const repl = {};

		const texto = String(q.texto || '').trim();
		if (texto) {
			repl.texto = `%${texto}%`;
			const busca = ['niveis.DESCRICAO LIKE :texto', 'niveis.SIGLA LIKE :texto'];
			if (/^\d{1,9}$/.test(texto)) { busca.push('niveis.CODIGO = :codigo'); repl.codigo = Number(texto); }
			where.push(`(${busca.join(' OR ')})`);
		}
		// Listas de outras telas mandam ativo=S; a listagem escolhe ativos, inativos ou todos
		if (['S', 'N'].includes(q.ativo)) { where.push('niveis.ATIVO = :ativo'); repl.ativo = q.ativo; }

		// Filtro avançado (JSON, catálogo em ./nivel_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosNivel.campos(), { permitido: await filtrosNivel.permitido(req) });
				if (compilado.sql) where.push(sqlComValores(compilado, (v) => publico.escape(v)));
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const condicao = where.join(' AND ');
		const [{ total }] = await publico.query(`SELECT COUNT(*) total FROM niveis WHERE ${condicao}`, { replacements: repl, type: QueryTypes.SELECT });
		if (q.somente_total === '1') return res.json({ total });

		// Colunas escolhidas na grid que não vêm no SELECT padrão (devolvidas como col_<chave>)
		const catalogo = filtrosNivel.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];

		let ordem = 'niveis.SIGLA ASC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) ordem = `${ORDENACOES[pedida.campo]} ${direcao}`;
			else if (pedida && extras.includes(pedida.campo)) ordem = `\`col_${pedida.campo}\` ${direcao}`;
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const data = await publico.query(
			`${SELECT}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')} FROM niveis WHERE ${condicao} ORDER BY ${ordem}, niveis.CODIGO ASC${pagina}`,
			{ replacements: repl, type: QueryTypes.SELECT }
		);
		res.json({ total, data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const nivel = codigo > 0 ? await buscar(codigo) : null;
		if (!nivel) return res.status(404).json({ message: 'Nível de margem não encontrado.' });
		res.json(nivel);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (372.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		const [codigo] = await publico.query(
			'INSERT INTO niveis (SIGLA, DESCRICAO, ATIVO, DATA_CADASTRO) VALUES (:sigla, :descricao, :ativo, CURDATE())',
			{ replacements: dados, type: QueryTypes.INSERT }
		);
		const nivel = await buscar(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(nivel), descricao: `${nivel.sigla} - ${nivel.descricao}` });
		res.json(nivel);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (372.03)');
	const id = req.params.id;
	try {
		const codigo = Number(helper.verificarDecodificarPk(id)) || 0;
		const atual = codigo > 0 ? await buscar(codigo) : null;
		if (!atual) return res.status(404).json({ message: `Nível de margem ${id} não encontrado.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		// Os produtos e as tabelas apontam para a letra/código do nível: a sigla de um nível em uso não muda
		if (dados.sigla !== String(atual.sigla || '').toUpperCase() && emUso(atual)) {
			return res.status(409).json({
				message: `A sigla do nível ${atual.sigla} não pode ser alterada porque ele está em uso (${descreverUso(atual)}). Os produtos guardam a letra do nível: troque o nível dos produtos antes, ou cadastre um nível novo com a outra sigla.`,
			});
		}

		await publico.query('UPDATE niveis SET SIGLA = :sigla, DESCRICAO = :descricao, ATIVO = :ativo WHERE CODIGO = :codigo',
			{ replacements: { ...dados, codigo }, type: QueryTypes.UPDATE });
		const depois = await buscar(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: `${depois.sigla} - ${depois.descricao}` });
		res.json(depois);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (372.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0).filter((c) => c > 0);
	try {
		if (!codigos.length) return res.status(404).json({ message: 'Nível(is) de margem não encontrado(s).' });

		const niveis = await publico.query(`${SELECT}, ${filtrosNivel.QTD_PRECOS} qtd_precos FROM niveis WHERE niveis.CODIGO IN (:codigos)`,
			{ replacements: { codigos }, type: QueryTypes.SELECT });
		if (!niveis.length) return res.status(404).json({ message: `Nível(is) de margem ${id} não encontrado(s).` });

		// Tudo ou nada: nível com produtos (pela letra) ou com LBV padrão numa tabela de preços não é excluído
		const usados = niveis.filter(emUso);
		if (usados.length) {
			return res.status(409).json({
				message: `Nenhum nível foi excluído. Em uso: ${usados.map((n) => `${n.sigla} - ${n.descricao} (${descreverUso(n)})`).join('; ')}. Desmarque ${usados.length === 1 ? 'este nível' : 'estes níveis'} e exclua os demais, ou inative o cadastro.`,
				em_uso: usados.map((n) => ({ codigo: n.codigo, sigla: n.sigla, descricao: n.descricao, produtos: Number(n.qtd_produtos), precos: Number(n.qtd_precos), tabelas: Number(n.qtd_tabelas) })),
			});
		}

		await publico.query('DELETE FROM niveis WHERE CODIGO IN (:codigos)', { replacements: { codigos: niveis.map((n) => n.codigo) }, type: QueryTypes.DELETE });
		for (const n of niveis) await auditoria.registrar(req, { ...LOG, registroId: n.codigo, acao: 'E', antes: paraLog(n), descricao: `${n.sigla} - ${n.descricao}` });
		res.json({ message: `${niveis.length} nível(is) de margem removido(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
