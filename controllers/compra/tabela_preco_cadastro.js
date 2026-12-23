const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('./tabela_preco_filtros');
const servicoPrecos = require('../../services/precos');

/*
 * Compras / Estoque > Custos e Preços > Tabelas de preços (SAX Web), sobre publico.tab_precos, como o cadastro do
 * desktop (TabPrecos.pas / CadTabPrecos.pas):
 *   - descrição única (sem diferenciar maiúsculas), ativa, site, código externo, ajustes (pelo custo e do desconto
 *     máximo), tabela base (um nível só, nunca a própria) com o reajuste sobre ela, periodicidade (Editora) e os níveis
 *     com o LBV padrão (tab_precos_niveis; o LBC é calculado);
 *   - tabela nova vira a padrão e a Consulta 1 se ainda não houver, e ganha as linhas zeradas de todos os produtos em
 *     prod_tabprecos e descmax_prod (na mesma transação);
 *   - com tabela base, os dois ajustes vêm da base; ao gravar uma base, as dependentes herdam os ajustes;
 *   - a padrão e a Consulta 1 não podem ser inativadas nem excluídas;
 *   - quem não é supervisor nem acesso restrito só vê as tabelas liberadas a ele (tabprecos_vendedor).
 * A exclusão é tudo ou nada: tabela usada em orçamentos, pedidos, notas, transações, empresas, integrações ou como
 * base de outra responde 409. A fórmula e os LBV_PADRAO_A..H (legados) ficam fora.
 * Os endpoints antigos /tabela_precos e /tab_precos (vendas e nota de entrada) continuam em routes/financeiro.
 */

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > Produtos > 024 - Tabelas de preços
const PERMISSOES = {
	consultar: ['024.01', 'Consultar'], novo: ['024.02', 'Novo'], alterar: ['024.03', 'Alterar'], excluir: ['024.04', 'Excluir'],
	relatorios: ['024.05', 'Relatórios'], padrao: ['024.06', 'Marcar como padrão'], consulta: ['024.07', 'Marcar como Tabela de Consulta'],
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 024 - Tabelas de preços';
const CAMINHO_477 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Gestão Vendas &gt; 477 - Clientes';

const AJUSTES_CUSTO = filtros.AJUSTES_CUSTO;
const AJUSTES_DESC = filtros.AJUSTES_DESC;
const PRINCIPAL = () => `${bancoEmpresa.prefixo()}_principal`;

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });
const inserir = async (sql, replacements, transaction) => (await publico.query(sql, { replacements, transaction, type: QueryTypes.INSERT }))[0];

function mensagemPermissao(acao, [codigo, funcao], caminho = CAMINHO_PERMISSAO) {
	return `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho} &gt; Marcar ${funcao} (${codigo})</small>`;
}

async function exigir(req, res, chave, acao) {
	if (await helper.verificarPermissao(PERMISSOES[chave][0], req.userId)) return true;
	res.status(403).json({ message: mensagemPermissao(acao, PERMISSOES[chave]) });
	return false;
}

// Supervisor e acesso restrito veem todas; os demais, só as tabelas liberadas a eles (como a consulta do desktop)
const veTodas = (req) => !!req.restrito || helper.ehSupervisor(req.supervisor);
const condicaoVisivel = (req, alias = 't') => (veTodas(req) ? '' : ` AND ${alias}.CODIGO IN (SELECT tv.COD_TABELA FROM tabprecos_vendedor tv WHERE tv.VENDEDOR = ${Number(req.userId) || 0})`);

const pk = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const sn = (v) => (String(v ?? '').trim().toUpperCase() === 'S' ? 'S' : 'N');
const dataIso = (d) => {
	if (!d) return null;
	const t = d instanceof Date ? d.toISOString() : String(d);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
function hoje() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
// LBC (lucro bruto sobre o custo) a partir do LBV padrão do nível, como CadTabPrecos.calcularLBC
function calcularLbc(lbv) {
	const v = Number(lbv) || 0;
	if (100 - v <= 0) return 0;
	return Math.round((((1 / (100 - v)) * 100 - 1) * 100) * 1000) / 1000;
}
const numeroBr = (v, casas = 3) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: casas });

// ---------------------------------------------------------------------------------------------------------------
// Leitura

const CAMPOS_BASE = () => `
	t.CODIGO codigo, TRIM(t.DESCRICAO) descricao, IF(t.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(t.DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro,
	t.ATIVO ativo, t.PADRAO padrao, t.CONSULTA1 consulta1, t.CONSULTA2 consulta2, COALESCE(t.SITE, 'N') site,
	TRIM(COALESCE(t.CODIGO_EXTERNO, '')) codigo_externo, t.AJUSTE_CUSTO ajuste_custo, t.AJUSTE_DESC ajuste_desc,
	COALESCE(t.TABELA_BASE_ID, 0) tabela_base_id, ${filtros.SQL.base} tabela_base,
	COALESCE(t.TIPO_REAJUSTE_TABELA_BASE, 'PERCENTUAL') tipo_reajuste, COALESCE(t.PERCENTUAL_REAJUSTE_TABELA_BASE, 0) percentual_reajuste,
	COALESCE(t.VALOR_REAJUSTE_TABELA_BASE, 0) valor_reajuste, COALESCE(t.PERIODICIDADE, 0) periodicidade_id,
	${filtros.SQL.produtos} produtos, ${filtros.SQL.clientes} clientes, ${filtros.SQL.vendedores} vendedores, ${filtros.SQL.dependentes} dependentes`;

// Linha como as telas recebem
function paraTela(l) {
	const d = { ...l };
	d.codigo = helper.verificarCodificarPk(l.codigo);
	d.tabela_base_id = Number(l.tabela_base_id) ? helper.verificarCodificarPk(l.tabela_base_id) : 0;
	d.reajuste = d.tipo_reajuste === 'VALOR' ? Number(l.valor_reajuste) || 0 : Number(l.percentual_reajuste) || 0;
	for (const c of ['produtos', 'clientes', 'vendedores', 'dependentes', 'percentual_reajuste', 'valor_reajuste', 'periodicidade_id']) d[c] = Number(l[c]) || 0;
	return d;
}

const ORDENACOES = {
	codigo: 't.CODIGO', descricao: 't.DESCRICAO', data_cadastro: 't.DATA_CADASTRO', tabela_base: 'tabela_base',
	produtos: 'produtos', clientes: 'clientes', vendedores: 'vendedores', dependentes: 'dependentes',
	codigo_externo: 'codigo_externo', site: 'site',
};

/** GET /tabela_preco_cadastro/filtros */
module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/**
 * GET /tabela_preco_cadastro — listagem (texto, ativo, sem_base, excluir, avancado, colunas, somente_total, ordem,
 * offset, limit). Quem não é supervisor só vê as tabelas liberadas a ele.
 */
module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const repl = {};
		let where = condicaoVisivel(req);

		const texto = String(q.texto || '').trim();
		if (texto) {
			repl.like = `%${texto.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
			repl.numero = /^\d+$/.test(texto) ? pk(texto) : -1;
			where += ' AND (t.DESCRICAO LIKE :like OR t.CODIGO_EXTERNO LIKE :like OR t.CODIGO = :numero)';
		}
		if (['S', 'N'].includes(String(q.ativo || '').toUpperCase())) {
			repl.ativo = String(q.ativo).toUpperCase();
			where += ' AND t.ATIVO = :ativo';
		}
		if (q.sem_base === '1') where += ' AND COALESCE(t.TABELA_BASE_ID, 0) = 0';
		if (q.excluir) {
			repl.excluir = pk(q.excluir);
			where += ' AND t.CODIGO <> :excluir';
		}
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
				if (compilado.sql) {
					where += ` AND (${compilado.sql})`;
					Object.assign(repl, compilado.repl);
				}
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}

		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM tab_precos t WHERE t.CODIGO <> 0${where}`, repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		// Colunas escolhidas na grid que não estão na listagem base (devolvidas como col_<chave>)
		const catalogo = filtros.colunas();
		const escolhidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : [];
		const extras = colunasGrid.selectExtra(catalogo, escolhidas);

		let ordem = 't.DESCRICAO ASC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			const expr = pedida && (ORDENACOES[pedida.campo] || colunasGrid.ordemDa(catalogo, escolhidas, pedida.campo));
			if (expr) ordem = `${expr} ${direcao}, t.DESCRICAO ASC`;
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT ${CAMPOS_BASE()}${extras} FROM tab_precos t WHERE t.CODIGO <> 0${where} ORDER BY ${ordem}${pagina}`, repl);
		res.json({ total: Number(total), data: linhas.map(paraTela) });
	} catch (erro) {
		console.error('Listagem de tabelas de preços:', erro);
		res.status(500).json({ message: 'Erro ao consultar as tabelas de preços.' });
	}
};

// Níveis da tabela (só os níveis ativos, como o desktop), com o LBC calculado
async function niveisDa(codigo, transaction) {
	const linhas = await consultar(`SELECT a.CODIGO id, a.NIVEL nivel, TRIM(n.SIGLA) sigla, TRIM(n.DESCRICAO) descricao, a.LBV_PADRAO lbv
		FROM tab_precos_niveis a JOIN niveis n ON n.CODIGO = a.NIVEL AND n.ATIVO = 'S' WHERE a.TAB_PRECO = :codigo ORDER BY n.SIGLA`, { codigo }, transaction);
	return linhas.map((l) => ({ id: l.id, nivel: Number(l.nivel), sigla: l.sigla || '', descricao: l.descricao || '', lbv: Number(l.lbv) || 0, lbc: calcularLbc(l.lbv) }));
}

// Registro completo (sem a lista de produtos); null se não existe ou não é visível ao usuário
async function carregar(req, codigo, transaction) {
	const [linha] = await consultar(`SELECT ${CAMPOS_BASE()}, ${filtros.SQL.sem_preco} sem_preco, ${filtros.SQL.promocao} promocao
		FROM tab_precos t WHERE t.CODIGO = :codigo${req ? condicaoVisivel(req) : ''}`, { codigo }, transaction);
	if (!linha) return null;
	const [niveis, dependentes, periodicidade] = await Promise.all([
		niveisDa(codigo, transaction),
		consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, ATIVO ativo FROM tab_precos WHERE TABELA_BASE_ID = :codigo ORDER BY DESCRICAO', { codigo }, transaction),
		Number(linha.periodicidade_id)
			? consultar(`SELECT TRIM(periodicidade) nome FROM ${PRINCIPAL()}.editora_periodicidade WHERE id = :id`, { id: linha.periodicidade_id }, transaction).catch(() => [])
			: [],
	]);
	const d = paraTela(linha);
	d.sem_preco = Number(linha.sem_preco) || 0;
	d.promocao = Number(linha.promocao) || 0;
	d.niveis = niveis;
	d.dependentes_lista = dependentes.map((x) => ({ ...x, codigo: helper.verificarCodificarPk(x.codigo) }));
	d.periodicidade = periodicidade[0] ? periodicidade[0].nome : '';
	return d;
}

// Há periodicidades cadastradas (módulo Editora)? A tela só mostra o campo nesse caso ou quando a tabela já tem uma
async function temEditora() {
	const [l] = await consultar(`SELECT COUNT(*) qtd FROM ${PRINCIPAL()}.editora_periodicidade`).catch(() => [{ qtd: 0 }]);
	return Number(l.qtd) > 0;
}

/** GET /tabela_preco_cadastro/:id — tabela com os níveis e as dependentes (sem os produtos: ver /:id/precos). */
module.exports.read = async function (req, res) {
	try {
		const d = await carregar(req, pk(req.params.id));
		if (!d) return res.status(404).json({ message: 'Tabela de preços não encontrada.' });
		d.editora = d.periodicidade_id > 0 || await temEditora();
		res.json(d);
	} catch (erro) {
		console.error('Tabela de preços:', erro);
		res.status(500).json({ message: 'Erro ao consultar a tabela de preços.' });
	}
};

/** GET /tabela_preco_cadastro/niveis — níveis ativos (para a grade de níveis do cadastro). */
module.exports.niveis = async function (req, res) {
	try {
		const texto = String(req.query.texto || '').trim();
		const linhas = await consultar(`SELECT CODIGO codigo, TRIM(SIGLA) sigla, TRIM(DESCRICAO) descricao FROM niveis WHERE ATIVO = 'S'
			${texto ? 'AND (SIGLA LIKE :like OR DESCRICAO LIKE :like)' : ''} ORDER BY SIGLA`, { like: `%${texto}%` });
		res.json({ total: linhas.length, data: linhas });
	} catch (erro) {
		console.error('Níveis:', erro);
		res.status(500).json({ message: 'Erro ao consultar os níveis.' });
	}
};

/** GET /tabela_preco_cadastro/periodicidades — periodicidades do módulo Editora. */
module.exports.periodicidades = async function (req, res) {
	try {
		const linhas = await consultar(`SELECT id codigo, TRIM(periodicidade) descricao, periodoDias dias FROM ${PRINCIPAL()}.editora_periodicidade ORDER BY id`).catch(() => []);
		res.json({ total: linhas.length, data: linhas });
	} catch (erro) {
		res.status(500).json({ message: 'Erro ao consultar as periodicidades.' });
	}
};

/**
 * GET /tabela_preco_cadastro/:id/precos — preços dos produtos da tabela, paginados (texto, situacao =
 * com_preco|sem_preco|promocao, nivel, ordem, offset, limit). Só consulta: a edição é no cadastro do produto.
 */
module.exports.precos = async function (req, res) {
	try {
		const codigo = pk(req.params.id);
		const [tabela] = await consultar(`SELECT t.CODIGO, t.AJUSTE_DESC ajuste_desc FROM tab_precos t WHERE t.CODIGO = :codigo${condicaoVisivel(req)}`, { codigo });
		if (!tabela) return res.status(404).json({ message: 'Tabela de preços não encontrada.' });

		const q = req.query;
		const repl = { codigo };
		let where = '';
		const texto = String(q.texto || '').trim();
		if (texto) {
			repl.like = `%${texto.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
			repl.numero = /^\d+$/.test(texto) ? Number(texto) : -1;
			where += ' AND (p.DESCRICAO LIKE :like OR p.REFERENCIA LIKE :like OR p.CODIGO = :numero)';
		}
		if (q.situacao === 'com_preco') where += ' AND pt.PRECO > 0';
		if (q.situacao === 'sem_preco') where += ' AND pt.PRECO <= 0';
		if (q.situacao === 'promocao') where += " AND pt.PROMOCAO > 0 AND (pt.VALID_PROM < '1900-01-01' OR pt.VALID_PROM >= CURDATE())";
		if (q.nivel) {
			repl.nivel = String(q.nivel).slice(0, 1);
			where += ' AND pt.NIVEL = :nivel';
		}
		const ordens = { produto: 'p.DESCRICAO', codigo: 'p.CODIGO', preco: 'pt.PRECO', promocao: 'pt.PROMOCAO', lbv: 'pt.LBV', nivel: 'pt.NIVEL' };
		let ordem = 'p.DESCRICAO ASC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida && ordens[pedida.campo]) ordem = `${ordens[pedida.campo]} ${String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, p.DESCRICAO ASC`;
		} catch (e) { /* padrão */ }
		const limit = Math.min(Math.max(parseInt(q.limit, 10) || 25, 1), 200);
		const offset = Math.max(parseInt(q.offset, 10) || 0, 0);

		const base = `FROM prod_tabprecos pt JOIN cad_prod p ON p.CODIGO = pt.PRODUTO WHERE pt.TABELA = :codigo AND pt.LIG_PROD_REFERENCIA = 0${where}`;
		const [[{ total }], linhas] = await Promise.all([
			consultar(`SELECT COUNT(*) total ${base}`, repl),
			consultar(`SELECT p.CODIGO produto_id, TRIM(p.DESCRICAO) produto, TRIM(COALESCE(p.REFERENCIA, '')) referencia, p.ATIVO ativo,
				pt.PRECO preco, pt.PROMOCAO promocao, IF(pt.VALID_PROM > '1900-01-01', DATE_FORMAT(pt.VALID_PROM, '%Y-%m-%d'), NULL) validade_promocao,
				pt.LBV lbv, pt.LBC lbc, TRIM(COALESCE(pt.NIVEL, '')) nivel, COALESCE(pt.PRECO_MINIMO, 0) preco_minimo,
				(SELECT IF(:ajuste = 'P', d.PERC, d.VALOR) FROM descmax_prod d WHERE d.PRODUTO = pt.PRODUTO AND d.TABELA = pt.TABELA AND d.LIG_COD_REFERENCIA = 0 ORDER BY d.UNIDADE LIMIT 1) desconto_maximo
				${base} ORDER BY ${ordem} LIMIT ${limit} OFFSET ${offset}`, { ...repl, ajuste: tabela.ajuste_desc }),
		]);
		res.json({
			total: Number(total), ajuste_desc: tabela.ajuste_desc,
			data: linhas.map((l) => ({
				...l, ajuste_desc: tabela.ajuste_desc, produto_id: helper.verificarCodificarPk(l.produto_id), preco: Number(l.preco) || 0, promocao: Number(l.promocao) || 0,
				lbv: Number(l.lbv) || 0, lbc: Number(l.lbc) || 0, preco_minimo: Number(l.preco_minimo) || 0,
				desconto_maximo: l.desconto_maximo === null ? null : Number(l.desconto_maximo) || 0,
			})),
		});
	} catch (erro) {
		console.error('Preços da tabela:', erro);
		res.status(500).json({ message: 'Erro ao consultar os preços da tabela.' });
	}
};

/** GET /tabela_preco_cadastro/:id/clientes — clientes vinculados (tabprecos_cliente), paginados com busca. */
module.exports.clientes = async function (req, res) {
	try {
		const codigo = pk(req.params.id);
		const [tabela] = await consultar(`SELECT t.CODIGO FROM tab_precos t WHERE t.CODIGO = :codigo${condicaoVisivel(req)}`, { codigo });
		if (!tabela) return res.status(404).json({ message: 'Tabela de preços não encontrada.' });
		const texto = String(req.query.texto || '').trim();
		const repl = { codigo, like: `%${texto}%`, numero: /^\d+$/.test(texto) ? Number(texto) : -1 };
		const where = texto ? ' AND (c.NOME LIKE :like OR c.APELIDO LIKE :like OR c.CIDADE LIKE :like OR c.CODIGO = :numero)' : '';
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 200);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const base = `FROM tabprecos_cliente tc JOIN cad_clie c ON c.CODIGO = tc.CLIENTE WHERE tc.COD_TABELA = :codigo${where}`;
		const [[{ total }], linhas] = await Promise.all([
			consultar(`SELECT COUNT(*) total ${base}`, repl),
			consultar(`SELECT c.CODIGO codigo, TRIM(c.NOME) nome, TRIM(c.APELIDO) apelido, TRIM(c.CIDADE) cidade, TRIM(c.ESTADO) estado, c.ATIVO ativo,
				IF(tc.PADRAO = 'S' OR c.COD_TABELA = tc.COD_TABELA, 'S', 'N') padrao
				${base} ORDER BY COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME) LIMIT ${limit} OFFSET ${offset}`, repl),
		]);
		res.json({ total: Number(total), data: linhas.map((l) => ({ ...l, codigo: helper.verificarCodificarPk(l.codigo) })) });
	} catch (erro) {
		console.error('Clientes da tabela:', erro);
		res.status(500).json({ message: 'Erro ao consultar os clientes da tabela.' });
	}
};

/** GET /tabela_preco_cadastro/:id/vendedores — colaboradores liberados (tabprecos_vendedor), paginados com busca. */
module.exports.vendedores = async function (req, res) {
	try {
		const codigo = pk(req.params.id);
		const [tabela] = await consultar(`SELECT t.CODIGO FROM tab_precos t WHERE t.CODIGO = :codigo${condicaoVisivel(req)}`, { codigo });
		if (!tabela) return res.status(404).json({ message: 'Tabela de preços não encontrada.' });
		const texto = String(req.query.texto || '').trim();
		const repl = { codigo, like: `%${texto}%`, numero: /^\d+$/.test(texto) ? Number(texto) : -1 };
		const where = texto ? ' AND (v.NOME LIKE :like OR v.APELIDO LIKE :like OR v.CODIGO = :numero)' : '';
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 200);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const base = `FROM tabprecos_vendedor tv JOIN cad_vend v ON v.CODIGO = tv.VENDEDOR WHERE tv.COD_TABELA = :codigo${where}`;
		const [[{ total }], linhas] = await Promise.all([
			consultar(`SELECT COUNT(*) total ${base}`, repl),
			consultar(`SELECT v.CODIGO codigo, TRIM(v.NOME) nome, TRIM(v.APELIDO) apelido, v.TIPO tipo, v.ATIVO ativo
				${base} ORDER BY COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME) LIMIT ${limit} OFFSET ${offset}`, repl),
		]);
		res.json({ total: Number(total), data: linhas.map((l) => ({ ...l, codigo: helper.verificarCodificarPk(l.codigo) })) });
	} catch (erro) {
		console.error('Colaboradores da tabela:', erro);
		res.status(500).json({ message: 'Erro ao consultar os colaboradores da tabela.' });
	}
};

/**
 * GET /tabela_preco_cadastro/:id/resumo — prévia da listagem: identificação, base e dependentes, produtos (com e sem
 * preço, em promoção), clientes, colaboradores, níveis e o último orçamento/pedido com a tabela (das empresas liberadas
 * ao usuário; de outro vendedor, só com a 477.02).
 */
module.exports.resumo = async function (req, res) {
	try {
		const codigo = pk(req.params.id);
		const d = await carregar(req, codigo);
		if (!d) return res.status(404).json({ message: 'Tabela de preços não encontrada.' });

		const [clientes, vendedores, [pedido]] = await Promise.all([
			consultar(`SELECT c.CODIGO codigo, COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) nome FROM tabprecos_cliente tc JOIN cad_clie c ON c.CODIGO = tc.CLIENTE
				WHERE tc.COD_TABELA = :codigo ORDER BY tc.CODIGO DESC LIMIT 5`, { codigo }),
			consultar(`SELECT v.CODIGO codigo, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) nome FROM tabprecos_vendedor tv JOIN cad_vend v ON v.CODIGO = tv.VENDEDOR
				WHERE tv.COD_TABELA = :codigo ORDER BY 2 LIMIT 8`, { codigo }),
			consultar(`SELECT o.CODIGO numero, IF(o.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d'), NULL) data, o.TIPO tipo, o.TOTAL_GERAL total,
				o.VENDEDOR vendedor_id, o.FILIAL filial, COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) cliente
				FROM ${PRINCIPAL()}.cad_orca o LEFT JOIN cad_clie c ON c.CODIGO = o.CLIENTE
				WHERE o.TABELA_PRECO_ID = :codigo${await filiais.condicao(req, 'o.FILIAL')} ORDER BY o.DATA_CADASTRO DESC, o.CODIGO DESC LIMIT 1`, { codigo }).catch(() => []),
		]);

		let ultimo = null;
		if (pedido) {
			const outro = Number(pedido.vendedor_id) !== Number(req.userId);
			const pode = !outro || veTodas(req) || await helper.verificarPermissao('477.02', req.userId);
			ultimo = pode
				? { numero: pedido.numero, data: pedido.data, tipo: pedido.tipo, total: Number(pedido.total) || 0, cliente: pedido.cliente || '', filial: pedido.filial }
				: { bloqueado: true, mensagem: mensagemPermissao('ver o último orçamento/pedido de outros vendedores', ['477.02', 'Visualizar Data da Última Compra, Outros Vendedores'], CAMINHO_477) };
		}
		res.json({
			...d,
			clientes_recentes: clientes.map((c) => ({ ...c, codigo: helper.verificarCodificarPk(c.codigo) })),
			vendedores_lista: vendedores.map((v) => ({ ...v, codigo: helper.verificarCodificarPk(v.codigo) })),
			ultimo_pedido: ultimo,
		});
	} catch (erro) {
		console.error('Resumo da tabela de preços:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo da tabela de preços.' });
	}
};

// ---------------------------------------------------------------------------------------------------------------
// Gravação

const LOG = {
	tabela: 'tab_precos',
	entidade: 'Tabela de preços',
	rotulos: {
		descricao: 'Descrição', ativo: 'Ativa', site: 'Usada no site', codigo_externo: 'Código externo', ajuste_custo: 'Ajuste pelo custo',
		ajuste_desc: 'Desconto máximo em', tabela_base: 'Tabela base', reajuste: 'Reajuste sobre a base', periodicidade: 'Periodicidade',
		padrao: 'Tabela padrão', consulta1: 'Tabela de consulta 1', consulta2: 'Tabela de consulta 2', niveis: 'Níveis (LBV padrão)',
	},
};

// Registro no formato do log: códigos pelo nome, como na tela
function paraLog(d) {
	if (!d) return null;
	const simNao = (v) => (v === 'S' ? 'Sim' : 'Não');
	const base = Number(d.tabela_base_id) ? `${d.tabela_base || ''} (${d.tabela_base_id})` : '';
	return {
		descricao: d.descricao, ativo: simNao(d.ativo), site: simNao(d.site), codigo_externo: d.codigo_externo || '',
		ajuste_custo: AJUSTES_CUSTO[d.ajuste_custo] || d.ajuste_custo, ajuste_desc: AJUSTES_DESC[d.ajuste_desc] || d.ajuste_desc,
		tabela_base: base,
		reajuste: base ? (d.tipo_reajuste === 'VALOR' ? `R$ ${numeroBr(d.reajuste, 2)}` : `${numeroBr(d.reajuste)}%`) : '',
		periodicidade: d.periodicidade || '', padrao: simNao(d.padrao), consulta1: simNao(d.consulta1), consulta2: simNao(d.consulta2),
		niveis: (d.niveis || []).map((n) => `${n.sigla}: ${numeroBr(n.lbv)}%`).join('; '),
	};
}

const numeroDe = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const t = String(v).trim();
	const n = typeof v === 'number' ? v : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
};

/**
 * Valida o corpo e devolve { dados (colunas de tab_precos), niveis, problemas }. `atual`: registro antes da alteração
 * (null ao incluir). Só os campos informados mudam na alteração.
 */
async function montarDados(body, atual) {
	const problemas = [];
	const dados = {};
	const informado = (c) => !atual || body[c] !== undefined;
	const codigo = atual ? Number(helper.verificarDecodificarPk(atual.codigo)) : 0;

	if (informado('descricao')) {
		const descricao = String(body.descricao ?? '').trim().replace(/\s+/g, ' ');
		if (!descricao) problemas.push('Informe a descrição');
		else if (descricao.length > 100) problemas.push('A descrição deve ter até 100 caracteres');
		else {
			const [igual] = await consultar('SELECT CODIGO codigo FROM tab_precos WHERE LOWER(TRIM(DESCRICAO)) = LOWER(:d) AND CODIGO <> :c LIMIT 1', { d: descricao, c: codigo });
			if (igual) problemas.push(`Já existe outra tabela de preços com esta descrição (código ${helper.verificarCodificarPk(igual.codigo)})`);
			dados.DESCRICAO = descricao;
		}
	}
	if (informado('ativo')) {
		dados.ATIVO = body.ativo === undefined ? 'S' : sn(body.ativo);
		if (atual && dados.ATIVO === 'N' && atual.padrao === 'S') problemas.push('A tabela padrão não pode ser inativada. Marque outra tabela como padrão antes');
		if (atual && dados.ATIVO === 'N' && atual.consulta1 === 'S') problemas.push('A tabela de consulta 1 não pode ser inativada. Marque outra tabela como consulta 1 antes');
	}
	if (informado('site')) dados.SITE = sn(body.site);
	if (informado('codigo_externo')) {
		dados.CODIGO_EXTERNO = String(body.codigo_externo ?? '').trim();
		if (dados.CODIGO_EXTERNO.length > 10) problemas.push('O código externo deve ter até 10 caracteres');
	}

	// Tabela base: um nível só de dependência, nunca a própria; com base, os ajustes vêm dela
	let base = null;
	if (informado('tabela_base_id')) {
		const baseId = pk(body.tabela_base_id);
		if (baseId) {
			[base] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, AJUSTE_CUSTO ajuste_custo, AJUSTE_DESC ajuste_desc, COALESCE(TABELA_BASE_ID, 0) base FROM tab_precos WHERE CODIGO = :b', { b: baseId });
			if (!base) problemas.push('Tabela base não encontrada');
			else if (baseId === codigo) problemas.push('A tabela não pode ser a base dela mesma');
			else if (Number(base.base)) problemas.push(`A tabela "${base.descricao}" já usa outra tabela como base e não pode ser base (só um nível de dependência)`);
			else if (atual && atual.dependentes > 0) problemas.push(`Esta tabela é base de ${atual.dependentes} outra(s) tabela(s) e por isso não pode ter tabela base (só um nível de dependência)`);
		}
		dados.TABELA_BASE_ID = baseId || null;
	} else if (atual && Number(atual.tabela_base_id)) {
		[base] = await consultar('SELECT CODIGO codigo, AJUSTE_CUSTO ajuste_custo, AJUSTE_DESC ajuste_desc FROM tab_precos WHERE CODIGO = :b', { b: pk(atual.tabela_base_id) });
	}
	if (base) {
		dados.AJUSTE_CUSTO = base.ajuste_custo;
		dados.AJUSTE_DESC = base.ajuste_desc;
	} else {
		if (informado('ajuste_custo')) {
			dados.AJUSTE_CUSTO = String(body.ajuste_custo ?? 'P').toUpperCase();
			if (!AJUSTES_CUSTO[dados.AJUSTE_CUSTO]) problemas.push('Ajuste pelo custo inválido (lucro bruto ou preços de venda)');
		}
		if (informado('ajuste_desc')) {
			dados.AJUSTE_DESC = String(body.ajuste_desc ?? 'V').toUpperCase();
			if (!AJUSTES_DESC[dados.AJUSTE_DESC]) problemas.push('Desconto máximo inválido (percentual ou valor)');
		}
	}

	// Reajuste sobre a base (percentual ou valor), como o desktop: grava o tipo e o valor na coluna do tipo
	if (informado('tipo_reajuste') || informado('reajuste')) {
		const tipo = String(body.tipo_reajuste ?? (atual ? atual.tipo_reajuste : 'PERCENTUAL')).toUpperCase();
		const valor = numeroDe(body.reajuste ?? (atual ? atual.reajuste : 0));
		if (!['PERCENTUAL', 'VALOR'].includes(tipo)) problemas.push('Tipo do reajuste inválido (percentual ou valor)');
		else if (!Number.isFinite(valor)) problemas.push('Reajuste sobre a base inválido');
		else if (tipo === 'PERCENTUAL' && (valor <= -100 || valor > 9999)) problemas.push('O reajuste percentual deve ficar entre -99,999% e 9.999%');
		else if (tipo === 'VALOR' && Math.abs(valor) > 999999) problemas.push('O reajuste em valor deve ficar entre -999.999 e 999.999');
		dados.TIPO_REAJUSTE_TABELA_BASE = tipo;
		dados.PERCENTUAL_REAJUSTE_TABELA_BASE = tipo === 'PERCENTUAL' && Number.isFinite(valor) ? valor : 0;
		dados.VALOR_REAJUSTE_TABELA_BASE = tipo === 'VALOR' && Number.isFinite(valor) ? valor : 0;
	}

	if (informado('periodicidade_id')) {
		const id = Number(body.periodicidade_id) || 0;
		if (id) {
			const [p] = await consultar(`SELECT id FROM ${PRINCIPAL()}.editora_periodicidade WHERE id = :id`, { id }).catch(() => []);
			if (!p) problemas.push('Periodicidade não encontrada');
		}
		dados.PERIODICIDADE = id;
	}

	// Níveis: [{ nivel (código do nível), lbv }] — cada nível uma vez, ativo, com LBV abaixo de 100%
	let niveis = null;
	if (body.niveis !== undefined) {
		niveis = [];
		const lista = Array.isArray(body.niveis) ? body.niveis : [];
		const codigos = [...new Set(lista.map((n) => Number(n && n.nivel) || 0).filter(Boolean))];
		const ativos = codigos.length ? await consultar("SELECT CODIGO codigo, TRIM(SIGLA) sigla FROM niveis WHERE CODIGO IN (:c) AND ATIVO = 'S'", { c: codigos }) : [];
		const vistos = new Set();
		for (const n of lista) {
			const nivel = Number(n && n.nivel) || 0;
			const ok = ativos.find((a) => Number(a.codigo) === nivel);
			const lbv = numeroDe(n && n.lbv);
			if (!ok) { problemas.push(`Nível ${nivel || '(vazio)'} não encontrado ou inativo`); continue; }
			if (vistos.has(nivel)) { problemas.push(`Nível ${ok.sigla} informado mais de uma vez`); continue; }
			vistos.add(nivel);
			if (!Number.isFinite(lbv) || lbv <= -1000 || lbv >= 100) { problemas.push(`LBV do nível ${ok.sigla} deve ser menor que 100%`); continue; }
			niveis.push({ nivel, lbv: Math.round(lbv * 1000) / 1000 });
		}
	}
	return { dados, niveis, problemas };
}

// Grava os níveis: atualiza os existentes, inclui os novos e remove os que saíram (só de níveis ativos, que a tela mostra)
async function gravarNiveis(codigo, niveis, transaction) {
	if (!niveis) return;
	const atuais = await consultar(`SELECT a.CODIGO id, a.NIVEL nivel FROM tab_precos_niveis a JOIN niveis n ON n.CODIGO = a.NIVEL AND n.ATIVO = 'S' WHERE a.TAB_PRECO = :codigo`, { codigo }, transaction);
	for (const n of niveis) {
		const existe = atuais.find((a) => Number(a.nivel) === n.nivel);
		if (existe) await executar('UPDATE tab_precos_niveis SET LBV_PADRAO = :lbv WHERE CODIGO = :id', { lbv: n.lbv, id: existe.id }, transaction);
		else await executar('INSERT INTO tab_precos_niveis (TAB_PRECO, DATA_CADASTRO, LBV_PADRAO, NIVEL) VALUES (:codigo, CURRENT_DATE, :lbv, :nivel)', { codigo, lbv: n.lbv, nivel: n.nivel }, transaction);
	}
	const sairam = atuais.filter((a) => !niveis.some((n) => n.nivel === Number(a.nivel))).map((a) => a.id);
	if (sairam.length) await executar('DELETE FROM tab_precos_niveis WHERE CODIGO IN (:ids)', { ids: sairam }, transaction);
}

function sqlUpdate(dados) {
	return Object.keys(dados).map((c) => `${c} = :${c}`).join(', ');
}

/** POST /tabela_preco_cadastro — inclui a tabela (024.02), com as linhas zeradas de todos os produtos, como o desktop. */
module.exports.create = async function (req, res) {
	if (!await exigir(req, res, 'novo', 'cadastrar tabelas de preços')) return;
	try {
		const { dados, niveis, problemas } = await montarDados(req.body || {}, null);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		const codigo = await publico.transaction(async (transaction) => {
			// Primeira tabela vira a padrão e a de consulta 1 (CadTabPrecos.btnGravarClick)
			const [{ padrao, consulta1 }] = await consultar("SELECT SUM(PADRAO = 'S') padrao, SUM(CONSULTA1 = 'S') consulta1 FROM tab_precos", {}, transaction);
			const linha = {
				...dados, DATA_CADASTRO: hoje(), PADRAO: Number(padrao) ? 'N' : 'S', CONSULTA1: Number(consulta1) ? 'N' : 'S', CONSULTA2: 'N',
				PERIODICIDADE: dados.PERIODICIDADE || 0, TIPO_REAJUSTE_TABELA_BASE: dados.TIPO_REAJUSTE_TABELA_BASE || 'PERCENTUAL',
			};
			const colunas = Object.keys(linha);
			const id = await inserir(`INSERT INTO tab_precos (${colunas.join(', ')}) VALUES (${colunas.map((c) => `:${c}`).join(', ')})`, linha, transaction);
			// Linhas zeradas de todos os produtos (o desktop grava assim; os preços são preenchidos no cadastro do produto)
			await servicoPrecos.criarLinhasTabela(id, { transaction });
			await gravarNiveis(id, niveis || [], transaction);
			return id;
		});

		const depois = await carregar(null, codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(depois), descricao: depois.descricao });
		await require('../../services/integracao/mercos/enfileirar').aoGravar('TABELA_PRECO', codigo);
		res.json(depois);
	} catch (erro) {
		console.error('Inclusão de tabela de preços:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar a tabela de preços.' });
	}
};

/** PUT /tabela_preco_cadastro/:id — altera a tabela (024.03); as dependentes herdam os ajustes. */
module.exports.update = async function (req, res) {
	if (!await exigir(req, res, 'alterar', 'alterar tabelas de preços')) return;
	try {
		const codigo = pk(req.params.id);
		const antes = await carregar(req, codigo);
		if (!antes) return res.status(404).json({ message: 'Tabela de preços não encontrada.' });

		const { dados, niveis, problemas } = await montarDados(req.body || {}, antes);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		const dependentesAntes = [];
		await publico.transaction(async (transaction) => {
			if (Object.keys(dados).length) await executar(`UPDATE tab_precos SET ${sqlUpdate(dados)} WHERE CODIGO = :codigo`, { ...dados, codigo }, transaction);
			await gravarNiveis(codigo, niveis, transaction);
			// As dependentes herdam os ajustes da base (TabelaPreco.ListaTabelaDependente no desktop)
			if (dados.AJUSTE_CUSTO || dados.AJUSTE_DESC) {
				const [atual] = await consultar('SELECT AJUSTE_CUSTO c, AJUSTE_DESC d FROM tab_precos WHERE CODIGO = :codigo', { codigo }, transaction);
				const mudam = await consultar('SELECT CODIGO codigo FROM tab_precos WHERE TABELA_BASE_ID = :codigo AND (AJUSTE_CUSTO <> :c OR AJUSTE_DESC <> :d)', { codigo, ...atual }, transaction);
				for (const m of mudam) dependentesAntes.push(await carregar(null, m.codigo, transaction));
				if (mudam.length) await executar('UPDATE tab_precos SET AJUSTE_CUSTO = :c, AJUSTE_DESC = :d WHERE TABELA_BASE_ID = :codigo', { codigo, ...atual }, transaction);
			}
		});

		const depois = await carregar(null, codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		for (const dep of dependentesAntes) {
			const novo = await carregar(null, pk(dep.codigo));
			await auditoria.registrar(req, { ...LOG, registroId: pk(dep.codigo), acao: 'A', antes: paraLog(dep), depois: paraLog(novo), descricao: `${novo.descricao} (ajustes herdados da tabela base)` });
		}
		await require('../../services/integracao/mercos/enfileirar').aoGravar('TABELA_PRECO', codigo);
		res.json(depois);
	} catch (erro) {
		console.error('Alteração de tabela de preços:', erro);
		res.status(500).json({ message: 'Erro ao alterar a tabela de preços.' });
	}
};

// ---------------------------------------------------------------------------------------------------------------
// Ações (Mais ações): marcar como padrão, consulta 1 e consulta 2, duplicar

async function marcar(req, res, { campo, permissao, acao, unica, alternar }) {
	if (!await exigir(req, res, permissao, acao)) return;
	try {
		const codigo = pk(req.params.id);
		const antes = await carregar(req, codigo);
		if (!antes) return res.status(404).json({ message: 'Tabela de preços não encontrada.' });
		const marcada = antes[campo] === 'S';
		const nomes = { padrao: 'a tabela padrão', consulta1: 'a tabela de consulta 1', consulta2: 'a tabela de consulta 2' };
		if (!marcada && antes.ativo !== 'S') return res.status(422).json({ message: `Uma tabela inativa não pode ser marcada como ${nomes[campo].replace(/^a /, '')}. Ative a tabela antes.` });
		if (marcada && !alternar) return res.status(422).json({ message: `Esta já é ${nomes[campo]}.` });

		const coluna = campo.toUpperCase();
		const anteriores = unica && !marcada ? await consultar(`SELECT CODIGO codigo FROM tab_precos WHERE ${coluna} = 'S' AND CODIGO <> :codigo`, { codigo }) : [];
		const antesOutras = await Promise.all(anteriores.map((a) => carregar(null, a.codigo)));
		await publico.transaction(async (transaction) => {
			if (unica && !marcada) await executar(`UPDATE tab_precos SET ${coluna} = 'N' WHERE ${coluna} = 'S'`, {}, transaction);
			// Marcar como padrão limpa a fórmula (legado do desktop)
			const extra = campo === 'padrao' ? ", FORMULA = ''" : '';
			await executar(`UPDATE tab_precos SET ${coluna} = :valor${extra} WHERE CODIGO = :codigo`, { valor: marcada ? 'N' : 'S', codigo }, transaction);
		});

		const depois = await carregar(null, codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		for (const o of antesOutras.filter(Boolean)) {
			const oDepois = await carregar(null, pk(o.codigo));
			await auditoria.registrar(req, { ...LOG, registroId: pk(o.codigo), acao: 'A', antes: paraLog(o), depois: paraLog(oDepois), descricao: oDepois.descricao });
		}
		res.json({ message: marcada ? `A tabela deixou de ser ${nomes[campo]}.` : `"${depois.descricao}" agora é ${nomes[campo]}.`, data: depois });
	} catch (erro) {
		console.error('Marcar tabela de preços:', erro);
		res.status(500).json({ message: 'Erro ao marcar a tabela de preços.' });
	}
}

/** POST /tabela_preco_cadastro/:id/padrao — 024.06: só uma padrão; recusa a inativa. */
module.exports.marcarPadrao = (req, res) => marcar(req, res, { campo: 'padrao', permissao: 'padrao', acao: 'marcar a tabela de preços padrão', unica: true });
/** POST /tabela_preco_cadastro/:id/consulta1 — 024.07: só uma; recusa a inativa. */
module.exports.marcarConsulta1 = (req, res) => marcar(req, res, { campo: 'consulta1', permissao: 'consulta', acao: 'marcar tabelas de consulta', unica: true });
/** POST /tabela_preco_cadastro/:id/consulta2 — 024.07: marca ou desmarca (só uma marcada). */
module.exports.marcarConsulta2 = (req, res) => marcar(req, res, { campo: 'consulta2', permissao: 'consulta', acao: 'marcar tabelas de consulta', unica: true, alternar: true });

const COLUNAS_PRECO = [
	'PRODUTO', 'LBV', 'LBC', 'PRECO', 'PROMOCAO', 'VALID_PROM', 'LIG_PROD_REFERENCIA', 'PERC_LBV_PROMOCAO', 'PERC_LBC_PROMOCAO',
	'PERC_MARGEM_ADICIONAL_CUSTO_PROMOCAO', 'PERC_MARGEM_ADICIONAL_VENDA_PROMOCAO', 'PERC_MARGEMLUCRO_TOTAL_CUSTO_PROMOCAO',
	'PERC_MARGEMLUCRO_TOTAL_VENDA_PROMOCAO', 'VALOR_TOTAL_MARGEM_ADICIONAL_PROMOCAO', 'VALOR_TOTAL_LUCRO_PROMOCAO', 'VALOR_TOTAL_MAGEMLUCRO_PROMOCAO',
	'VALIDADE_PRECO_NORMAL', 'PERC_MARGEM_ADICIONAL_CUSTO', 'PERC_MARGEM_ADICIONAL_VENDA', 'PERC_MARGEMLUCRO_TOTAL_CUSTO', 'PERC_MARGEMLUCRO_TOTAL_VENDA',
	'VALOR_TOTAL_MARGEM_ADICIONAL', 'VALOR_TOTAL_LUCRO', 'VALOR_TOTAL_MAGEMLUCRO', 'PRECO_MINIMO', 'PRECO_MINIMO_PROMOCAO', 'PONTO_EQUILIBRIO',
	'PONTO_EQUILIBRIO_PROMOCAO', 'NIVEL', 'UNID_PROD', 'PROMOCIONAL_MARCADO', 'AJUSTE_PELO_CUSTO_MEDIO',
];
const COLUNAS_DESCMAX = ['PRODUTO', 'UNIDADE', 'PERC', 'VALOR', 'LIG_COD_REFERENCIA', 'PERC_PROMOCIONAL', 'VALOR_PROMOCIONAL'];

/**
 * POST /tabela_preco_cadastro/:id/duplicar — 024.02: copia a tabela, os preços de todos os produtos, os descontos
 * máximos e os níveis. Corrige o desktop: a cópia nunca leva a padrão nem as consultas, e ganha uma descrição única.
 */
module.exports.duplicar = async function (req, res) {
	if (!await exigir(req, res, 'novo', 'duplicar tabelas de preços')) return;
	try {
		const origem = pk(req.params.id);
		const antes = await carregar(req, origem);
		if (!antes) return res.status(404).json({ message: 'Tabela de preços não encontrada.' });

		// Descrição única: "<descrição> (cópia)", "(cópia 2)"...
		let descricao = '';
		for (let n = 1; n < 100; n++) {
			const sufixo = n === 1 ? ' (cópia)' : ` (cópia ${n})`;
			const candidata = antes.descricao.slice(0, 100 - sufixo.length) + sufixo;
			const [igual] = await consultar('SELECT CODIGO FROM tab_precos WHERE LOWER(TRIM(DESCRICAO)) = LOWER(:d) LIMIT 1', { d: candidata });
			if (!igual) { descricao = candidata; break; }
		}
		if (!descricao) return res.status(422).json({ message: 'Não foi possível gerar uma descrição única para a cópia. Renomeie as cópias anteriores.' });

		const codigo = await publico.transaction(async (transaction) => {
			const id = await inserir(`INSERT INTO tab_precos (DESCRICAO, FORMULA, DATA_CADASTRO, AJUSTE_CUSTO, AJUSTE_DESC, PADRAO, CONSULTA1, CONSULTA2, ATIVO,
					PERIODICIDADE, SITE, TABELA_BASE_ID, TIPO_REAJUSTE_TABELA_BASE, PERCENTUAL_REAJUSTE_TABELA_BASE, VALOR_REAJUSTE_TABELA_BASE)
				SELECT :descricao, FORMULA, :hoje, AJUSTE_CUSTO, AJUSTE_DESC, 'N', 'N', 'N', ATIVO,
					COALESCE(PERIODICIDADE, 0), 'N', TABELA_BASE_ID, TIPO_REAJUSTE_TABELA_BASE, PERCENTUAL_REAJUSTE_TABELA_BASE, VALOR_REAJUSTE_TABELA_BASE
				FROM tab_precos WHERE CODIGO = :origem`, { descricao, hoje: hoje(), origem }, transaction);
			await servicoPrecos.duplicarTabela(origem, id, { colunasPreco: COLUNAS_PRECO, colunasDesconto: COLUNAS_DESCMAX, transaction });
			await executar(`INSERT INTO tab_precos_niveis (DESCRICAO, TAB_PRECO, DATA_CADASTRO, LBV_PADRAO, NIVEL) SELECT DESCRICAO, :id, CURRENT_DATE, LBV_PADRAO, NIVEL
				FROM tab_precos_niveis WHERE TAB_PRECO = :origem`, { id, origem }, transaction);
			return id;
		});

		const depois = await carregar(null, codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(depois), descricao: `${depois.descricao} (cópia da tabela ${antes.codigo} - ${antes.descricao})` });
		await require('../../services/integracao/mercos/enfileirar').aoGravar('TABELA_PRECO', codigo);
		res.json({ message: `Tabela duplicada: "${depois.descricao}", com os preços de ${depois.produtos.toLocaleString('pt-BR')} produto(s).`, data: depois });
	} catch (erro) {
		console.error('Duplicar tabela de preços:', erro);
		res.status(500).json({ message: 'Erro ao duplicar a tabela de preços.' });
	}
};

// ---------------------------------------------------------------------------------------------------------------
// Exclusão

/*
 * Onde a tabela é usada (sem chave estrangeira: o desktop grava 0/nulo para "sem tabela"). Os usos fixos têm nome
 * para o usuário; as colunas TABELA_PRECO*_ID das integrações e parâmetros são achadas no information_schema (cada
 * cliente tem um conjunto diferente de integrações) e guardadas por empresa.
 */
const USOS_FIXOS = () => [
	{ nome: 'orçamentos e pedidos', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL()}.cad_orca WHERE TABELA_PRECO_ID = :codigo` },
	{ nome: 'itens de orçamentos e pedidos', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL()}.pro_orca WHERE Id_TabPreco = :codigo OR TABELA = :codigo` },
	{ nome: 'grades de orçamentos e pedidos', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL()}.grad_orca WHERE TABELA = :codigo` },
	{ nome: 'notas fiscais e movimentos de estoque', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL()}.mvto_produtos WHERE COD_TABELA = :codigo` },
	{ nome: 'notas fiscais em digitação', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL()}.mvto_produtos_espelho WHERE COD_TABELA = :codigo` },
	{ nome: 'transações', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL()}.transacoes WHERE TAB_PRECOS = :codigo` },
	{ nome: 'itens de padronizados', sql: 'SELECT COUNT(*) qtd FROM ite_padr WHERE TABELA_PRECOS = :codigo' },
	// Dependentes excluídas no mesmo lote não contam
	{ nome: 'tabela base de outras tabelas', sql: 'SELECT COUNT(*) qtd FROM tab_precos WHERE TABELA_BASE_ID = :codigo AND CODIGO NOT IN (:lote)' },
];
const TABELAS_FIXAS = new Set(['cad_orca', 'pro_orca', 'grad_orca', 'mvto_produtos', 'mvto_produtos_espelho', 'transacoes', 'tab_precos', 'pendencias_integracao']);
const cacheUsos = bancoEmpresa.porEmpresa(() => ({ lista: null }));

function nomeAmigavel(tabela) {
	if (tabela === 'empresas') return 'parâmetros das empresas';
	const t = tabela.replace(/^integracao_/, 'integração ').replace(/_/g, ' ');
	return t.startsWith('integração') ? t : `cadastro ${t}`;
}

async function usosDinamicos() {
	const cache = cacheUsos();
	if (cache.lista) return cache.lista;
	const prefixo = bancoEmpresa.prefixo();
	const colunas = await consultar(`SELECT c.TABLE_SCHEMA banco, c.TABLE_NAME tabela, c.COLUMN_NAME coluna FROM information_schema.COLUMNS c
		JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME AND t.TABLE_TYPE = 'BASE TABLE'
		WHERE c.TABLE_SCHEMA IN (:bancos) AND c.DATA_TYPE IN ('int', 'bigint', 'smallint', 'mediumint')
		  AND (UPPER(c.COLUMN_NAME) LIKE 'TABELA\\_PRECO%\\_ID' OR UPPER(c.COLUMN_NAME) LIKE '%\\_TABELA\\_PRECO\\_ID'
		       OR UPPER(c.COLUMN_NAME) IN ('LIG_ID_TABELAPRECO', 'ID_TABPRECO', 'ID_TABELA_PRECO'))
		  AND UPPER(c.COLUMN_NAME) NOT LIKE '%MERCOS%'`, { bancos: [`${prefixo}_principal`, `${prefixo}_publico`] });
	cache.lista = colunas
		.filter((c) => !TABELAS_FIXAS.has(c.tabela) && !/^bkp|old|temp|\./i.test(c.tabela))
		.map((c) => ({ nome: nomeAmigavel(c.tabela), sql: `SELECT COUNT(*) qtd FROM \`${c.banco}\`.\`${c.tabela}\` WHERE \`${c.coluna}\` = :codigo` }));
	return cache.lista;
}

async function usosDa(codigo, lote = [codigo]) {
	const usos = [];
	const porNome = new Map();
	for (const uso of [...USOS_FIXOS(), ...await usosDinamicos()]) {
		try {
			const [linha] = await consultar(uso.sql, { codigo, lote });
			if (linha && Number(linha.qtd) > 0) porNome.set(uso.nome, (porNome.get(uso.nome) || 0) + Number(linha.qtd));
		} catch (erro) {
			// Tabela ou coluna que não existe neste cliente: não há uso a conferir
			if (!/ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR/.test(erro && erro.original ? erro.original.code : '')) throw erro;
		}
	}
	for (const [nome, qtd] of porNome) usos.push(`${nome} (${qtd.toLocaleString('pt-BR')})`);
	return usos;
}

/**
 * DELETE /tabela_preco_cadastro/:ids — exclui uma ou várias (024.04), tudo ou nada: se alguma for a padrão, a Consulta 1
 * ou estiver em uso, nenhuma é excluída (409 com os motivos). Sem uso, apaga os vínculos numa transação e zera o
 * COD_TABELA dos clientes (como o desktop).
 */
module.exports.delete = async function (req, res) {
	if (!await exigir(req, res, 'excluir', 'excluir tabelas de preços')) return;
	try {
		const codigos = [...new Set(String(req.params.id).split(',').map(pk).filter(Boolean))];
		if (!codigos.length) return res.status(422).json({ message: 'Informe as tabelas a excluir.' });

		const registros = [];
		const naoAchadas = [];
		for (const codigo of codigos) {
			const d = await carregar(req, codigo);
			if (d) registros.push(d); else naoAchadas.push(codigo);
		}
		if (naoAchadas.length) return res.status(404).json({ message: `Tabela(s) de preços não encontrada(s): ${naoAchadas.join(', ')}.` });

		const impedimentos = [];
		for (const d of registros) {
			const motivos = [];
			if (d.padrao === 'S') motivos.push('é a tabela padrão');
			if (d.consulta1 === 'S') motivos.push('é a tabela de consulta 1');
			motivos.push(...await usosDa(pk(d.codigo), codigos));
			if (motivos.length) impedimentos.push(`${d.codigo} - ${d.descricao} (${motivos.join(', ')})`);
		}
		if (impedimentos.length) {
			return res.status(409).json({
				message: `Nenhuma tabela foi excluída. ${impedimentos.length === 1 ? 'Em uso' : 'Em uso'}: ${impedimentos.join('; ')}. Desmarque ${impedimentos.length === 1 ? 'esta tabela' : 'estas tabelas'} e exclua as demais, ou inative.`,
			});
		}

		const codigosMercos = await require('../../services/integracao/mercos/enfileirar').codigosNaMercos('TABELA_PRECO', codigos);
		await publico.transaction(async (transaction) => {
			const repl = { codigos };
			await executar('UPDATE cad_clie SET COD_TABELA = 0 WHERE COD_TABELA IN (:codigos)', repl, transaction);
			await executar('UPDATE cad_clie_prospect SET COD_TABELA = 0 WHERE COD_TABELA IN (:codigos)', repl, transaction).catch(() => null);
			// Preços, descontos e margens da tabela: pelo serviço único de preços
			await servicoPrecos.excluirVinculosTabela(codigos, { transaction });
			for (const [tabela, coluna] of [['tabprecos_cliente', 'COD_TABELA'], ['tabprecos_vendedor', 'COD_TABELA'], ['tab_precos_niveis', 'TAB_PRECO']]) {
				await executar(`DELETE FROM ${tabela} WHERE ${coluna} IN (:codigos)`, repl, transaction);
			}
			await executar('DELETE FROM tab_precos WHERE CODIGO IN (:codigos)', repl, transaction);
		});

		for (const d of registros) await auditoria.registrar(req, { ...LOG, registroId: pk(d.codigo), acao: 'E', antes: paraLog(d), descricao: d.descricao });
		await require('../../services/integracao/mercos/enfileirar').aoExcluir('TABELA_PRECO', codigosMercos);
		res.json({ message: registros.length === 1 ? 'Tabela de preços excluída.' : `${registros.length} tabelas de preços excluídas.` });
	} catch (erro) {
		console.error('Exclusão de tabela de preços:', erro);
		res.status(500).json({ message: 'Erro ao excluir a tabela de preços.' });
	}
};

module.exports.PERMISSOES = PERMISSOES;
// Tabelas liberadas ao usuário (também usada pelo Reajuste de preços)
module.exports.condicaoVisivel = condicaoVisivel;
module.exports.mensagemPermissao = mensagemPermissao;
// Usados pelas ações entre tabelas (tabela_preco_acoes.js)
module.exports._interno = { exigir, carregar, pk, paraLog, consultar, executar, LOG, COLUNAS_PRECO, COLUNAS_DESCMAX };
